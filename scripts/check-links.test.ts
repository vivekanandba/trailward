import { describe, it, expect } from "vitest";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  collectUrls,
  sampleByHost,
  runCheckLinks,
  probe,
  githubOutput,
  readListed,
} from "./check-links";
import { memoryIO } from "./lib/buildIO";
import type { Result } from "./lib/linkcheck";
import type { Trek } from "../src/lib/trek";

const trek = (over: Partial<Trek> & Pick<Trek, "id">): Trek => ({
  name: over.id,
  lat: 13,
  lng: 77,
  tier: "discovery",
  sources: [],
  verified: false,
  ...over,
});

describe("collectUrls (spec 37/40)", () => {
  it("gathers source, image and gazetteer URLs, de-duplicated", () => {
    const urls = collectUrls(
      [
        trek({ id: "a", sources: ["https://en.wikipedia.org/wiki/X", "https://geonames.org/1"] }),
        trek({ id: "b", sources: ["https://en.wikipedia.org/wiki/X"] }), // dupe
        trek({ id: "c", image: { url: "https://upload.wikimedia.org/p.jpg", attribution: "x" } }),
        trek({
          id: "d",
          historicalNote: { text: "t", source: "s", year: 1908, url: "https://archive.org/q" },
        }),
      ],
      [],
    );
    expect(urls.sort()).toEqual([
      "https://archive.org/q",
      "https://en.wikipedia.org/wiki/X",
      "https://geonames.org/1",
      "https://upload.wikimedia.org/p.jpg",
    ]);
  });

  it("harvests links out of the content pages too", () => {
    const urls = collectUrls([], ["See [OSM](https://www.openstreetmap.org/copyright) and more."]);
    expect(urls).toContain("https://www.openstreetmap.org/copyright");
  });

  it("ignores non-https references — only real external links rot", () => {
    const urls = collectUrls([trek({ id: "a", sources: ["/trailward/about/"] })], ["no links"]);
    expect(urls).toEqual([]);
  });

  it("strips trailing punctuation picked up from prose", () => {
    expect(collectUrls([], ["see https://example.com/page."])).toEqual([
      "https://example.com/page",
    ]);
  });
});

describe("sampleByHost (spec 37 — a representative sample, not 120k round-trips)", () => {
  const urls = [
    "https://a.com/1",
    "https://a.com/2",
    "https://a.com/3",
    "https://b.com/1",
    "https://b.com/2",
  ];

  it("caps the number checked per host", () => {
    const picked = sampleByHost(urls, 2);
    expect(picked.filter((u) => u.includes("a.com"))).toHaveLength(2);
    expect(picked.filter((u) => u.includes("b.com"))).toHaveLength(2);
  });

  it("covers EVERY host — a host checked zero times is a blind spot", () => {
    const hosts = new Set(sampleByHost(urls, 1).map((u) => new URL(u).hostname));
    expect(hosts).toEqual(new Set(["a.com", "b.com"]));
  });

  it("skips unparseable entries instead of throwing mid-run", () => {
    expect(() => sampleByHost(["not a url", ...urls], 1)).not.toThrow();
  });
});

describe("check-links run (spec 37/41)", () => {
  const ROOT = "/repo";
  const trek = (over: Partial<Trek> & Pick<Trek, "id">): Trek => ({
    name: over.id!,
    lat: 13,
    lng: 77,
    tier: "discovery",
    sources: [],
    verified: false,
    ...over,
  });

  const seeded = (treks: Trek[], content: Record<string, string> = { "about.md": "" }) =>
    memoryIO({
      [`${ROOT}/src/data/treks.json`]: JSON.stringify(treks),
      ...Object.fromEntries(Object.entries(content).map(([f, b]) => [`${ROOT}/content/${f}`, b])),
    });

  const ok = (url: string): Result => ({ url, outcome: "ok", status: 200, finalUrl: url });

  it("collects URLs from the dataset AND from every content page", async () => {
    const io = seeded([trek({ id: "a", sources: ["https://a.example/x"] })], {
      "about.md": "See [b](https://b.example/y).",
      "faq.md": "And [c](https://c.example/z).",
    });
    const asked: string[] = [];
    const out = await runCheckLinks(
      io,
      ROOT,
      {
        probe: async (u) => {
          asked.push(u);
          return ok(u);
        },
      },
      true,
    );
    expect(out.urls).toBe(3);
    // A content page added later must be probed too — that is the whole point
    // of deriving the list rather than hardcoding it.
    expect(asked.sort()).toEqual([
      "https://a.example/x",
      "https://b.example/y",
      "https://c.example/z",
    ]);
  });

  it("samples by host by default, and probes everything with --all", async () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      trek({ id: `t${i}`, sources: [`https://same.example/${i}`] }),
    );
    const sampled = await runCheckLinks(seeded(many), ROOT, { probe: async (u) => ok(u) }, false);
    const every = await runCheckLinks(seeded(many), ROOT, { probe: async (u) => ok(u) }, true);
    expect(sampled.checked).toBeLessThan(every.checked);
    expect(every.checked).toBe(30);
  });

  it("calls probe with ONLY the url — map would otherwise pass the index", async () => {
    // `.map(deps.probe)` hands (url, index, array) to a probe whose second
    // parameter is the fetch implementation. Every call then throws inside
    // probe's own try/catch and the run reports total link rot, exit 0.
    const args: unknown[][] = [];
    const io = seeded([trek({ id: "a", sources: ["https://a.example/x"] })]);
    await runCheckLinks(
      io,
      ROOT,
      {
        probe: async (...rest: unknown[]) => {
          args.push(rest);
          return ok(rest[0] as string);
        },
      },
      true,
    );
    expect(args[0]).toHaveLength(1);
  });

  it("names a broken link in the report but stays ADVISORY (exit 0)", async () => {
    // Deliberate: link rot is upstream's doing, and a red build every time a
    // third party reorganises its site would train everyone to ignore it. The
    // report has to name the URL, though, or the job tells nobody anything.
    const io = seeded([trek({ id: "a", sources: ["https://gone.example/x"] })]);
    const out = await runCheckLinks(
      io,
      ROOT,
      { probe: async (u) => ({ url: u, outcome: "failed", status: 404, finalUrl: u }) },
      true,
    );
    expect(out.exitCode).toBe(0);
    expect(out.text).toContain("https://gone.example/x");
    expect(out.text).toMatch(/failed/i);
  });

  it("hands over a verdict for the dead-link issue, from a full run only", async () => {
    // A sample that happened to miss the dead link must not close the issue.
    const io = () => seeded([trek({ id: "a", sources: ["https://gone.example/x"] })]);
    const verdicts: string[] = [];
    const deps = {
      probe: async (u: string): Promise<Result> => ({ url: u, outcome: "failed", status: 404 }),
      writeVerdict: (v: { result: string; message: string }) =>
        void verdicts.push(`${v.result} ${v.message}`),
    };
    await runCheckLinks(io(), ROOT, deps, false);
    expect(verdicts).toEqual([]);
    await runCheckLinks(io(), ROOT, deps, true);
    expect(verdicts).toHaveLength(1);
    expect(verdicts[0]).toMatch(/^failure [\s\S]*https:\/\/gone\.example\/x/);
  });

  it("judges the run against what the open issue lists, read before probing", async () => {
    const io = seeded([
      trek({ id: "a", sources: ["https://was-dead.example/x", "https://b.example/x"] }),
    ]);
    const order: string[] = [];
    await runCheckLinks(
      io,
      ROOT,
      {
        listedBefore: () => (order.push("read"), ["https://was-dead.example/x"]),
        probe: async (u) => (
          order.push("probe"),
          u.includes("was-dead") ? { url: u, outcome: "unverified", status: 429 } : ok(u)
        ),
        writeVerdict: (v) => void order.push(v.result),
      },
      true,
    );
    expect(order).toEqual(["read", "probe", "probe", "skipped"]);
  });

  it("passes its report to the CI step summary when one is available", async () => {
    const io = seeded([trek({ id: "a", sources: ["https://a.example/x"] })]);
    const written: string[] = [];
    await runCheckLinks(
      io,
      ROOT,
      { probe: async (u) => ok(u), writeSummary: (t) => written.push(t) },
      true,
    );
    expect(written).toHaveLength(1);
    expect(written[0]).toBe((await Promise.resolve(io.logs)).at(-1));
  });
});

describe("probe (spec 37)", () => {
  it("falls back to GET when a host does not implement HEAD", async () => {
    const methods: string[] = [];
    const fake = (async (_u: string, init: RequestInit) => {
      methods.push(init.method!);
      return { status: methods.length === 1 ? 405 : 200, url: "https://x.example/" };
    }) as unknown as typeof fetch;
    const r = await probe("https://x.example/", fake);
    expect(methods).toEqual(["HEAD", "GET"]);
    expect(r.status).toBe(200);
  });

  it("reports a thrown transport error as a result, never crashing the run", async () => {
    const fake = (async () => {
      throw new Error("ENOTFOUND");
    }) as unknown as typeof fetch;
    const r = await probe("https://nope.example/", fake);
    expect(r.status).toBe(0);
    expect(r.outcome).toBeTruthy();
  });
});

describe("githubOutput", () => {
  it("writes a multi-line value between two copies of its delimiter", () => {
    expect(githubOutput({ result: "failure", message: "a\nb" }, "EOF1")).toBe(
      "result<<EOF1\nfailure\nEOF1\nmessage<<EOF1\na\nb\nEOF1\n",
    );
  });
});

describe("readListed — what the open issue says is dead (spec 37)", () => {
  // A fake gh serving the REST shapes, applying the script's own --jq filter.
  const list = (...urls: string[]) => ["```", ...urls.map((u) => `${u} (404)`), "```"].join("\n");
  const issue = (number: number, type: string, body: string) => ({
    number,
    title: "T",
    user: { type },
    body,
  });
  function read(issues: object[], comments: object[], rc = 0) {
    const dir = mkdtempSync(join(tmpdir(), "listed-"));
    try {
      writeFileSync(join(dir, "issues"), JSON.stringify(issues));
      writeFileSync(join(dir, "comments"), JSON.stringify(comments));
      writeFileSync(
        join(dir, "gh"),
        `#!/bin/bash\n[ ${rc} = 0 ] || exit ${rc}\ncase "$3" in */comments*) f=comments ;; *) f=issues ;; esac\njq -r "$5" "${dir}/$f"\n`,
      );
      chmodSync(join(dir, "gh"), 0o755);
      const PATH = `${dir}:${process.env.PATH}`;
      return readListed({ ...process.env, PATH, DEAD_LINKS_TITLE: "T", GH_REPO: "o/r" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("is the bot's latest list, whatever anyone else writes there", () => {
    const comments = [
      { user: { type: "Bot" }, body: list("https://a/2") },
      { user: { type: "User" }, body: list("https://evil/3") },
    ];
    expect(read([issue(5, "Bot", list("https://a/1"))], comments)).toEqual(["https://a/2"]);
    expect(read([issue(5, "Bot", list("https://a/1"))], [])).toEqual(["https://a/1"]);
  });

  it("is empty with no issue of the bot's, and unknown with one it cannot read", () => {
    expect(read([issue(5, "User", list("https://a/1"))], [])).toEqual([]);
    expect(read([issue(5, "Bot", "edited away")], [])).toBeNull();
  });

  it("throws when gh fails or it is not told where to look", () => {
    expect(() => read([], [], 1)).toThrow();
    expect(() => readListed({})).toThrow(/required/);
  });
});
