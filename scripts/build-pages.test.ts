import { describe, it, expect } from "vitest";
import { runBuildPages, pagePathsFor } from "./build-pages";
import { memoryIOWithSlugs as memoryIO } from "./lib/testIO";
import { parseTrekPage } from "./lib/deploycheck";
import type { Trek } from "../src/lib/trek";

// The app build's font files, which build-pages declares on every page (spec 08).
const FONT_ASSETS = {
  "/repo/dist/assets/inter-latin-var-t.woff2": "",
  "/repo/dist/assets/inter-latin-ext-var-t.woff2": "",
};

const trek = (over: Partial<Trek> & Pick<Trek, "id" | "name">): Trek => ({
  lat: 13,
  lng: 77,
  tier: "discovery",
  sources: [],
  verified: false,
  ...over,
});

const TREKS: Trek[] = [
  trek({ id: "skandagiri", name: "Skandagiri", tier: "curated", elevationM: 1350 }),
  trek({
    id: "gn-1",
    name: "Kumara Parvatha",
    highlights: "A long ridge walk.",
    lat: 12.6,
    lng: 75.6,
  }),
  trek({ id: "d12-9", name: "Unnamed peak (~912 m)", lat: 15, lng: 76 }),
];

const ROOT = "/repo";
const P = pagePathsFor(ROOT);

const ABOUT = [
  "---",
  "title: About",
  "description: What this is.",
  "---",
  "",
  "# About",
  "",
  "Body.",
].join("\n");

function seeded() {
  return memoryIO({
    ...FONT_ASSETS,
    [P.treks]: JSON.stringify(TREKS),
    [`${P.contentDir}/about.md`]: ABOUT,
  });
}

describe("build-pages run (spec 35/36/40)", () => {
  it("writes one page per qualifying trek, and never for an Unnamed pin", () => {
    const io = seeded();
    const out = runBuildPages(io, ROOT, ["about.md"], "2026-09-19");
    expect(io.files.has(`${P.outDir}/skandagiri/index.html`)).toBe(true);
    expect(io.files.has(`${P.outDir}/kumara-parvatha/index.html`)).toBe(true);
    expect([...io.files.keys()].some((k) => k.includes("unnamed"))).toBe(false);
    expect(out.treks).toBe(2);
  });

  it("every written trek page's JSON-LD url is its own canonical (spec 44 R1)", () => {
    const io = seeded();
    runBuildPages(io, ROOT, ["about.md"], "2026-09-19");
    const pages = [...io.files.keys()].filter((k) => k.startsWith(`${P.outDir}/`));
    // gn-1 lives at kumara-parvatha/ — the case that was wrong on 3,815 pages.
    expect(pages).toContain(`${P.outDir}/kumara-parvatha/index.html`);
    for (const path of pages) {
      const page = parseTrekPage(io.files.get(path)!);
      expect(page.canonical, path).toBeDefined();
      expect(page.jsonLdUrl, path).toBe(page.canonical);
    }
  });

  it("renders the authored content page AND the generated data page", () => {
    const io = seeded();
    const out = runBuildPages(io, ROOT, ["about.md"], "2026-09-19");
    expect(out.content).toEqual(["about", "data"]);
    expect(io.files.get(`${P.distDir}/about/index.html`)).toContain("<h1");
    const data = io.files.get(`${P.distDir}/data/index.html`)!;
    // Counted from the dataset, never typed by hand.
    expect(data).toContain("Total summits");
    expect(data).toContain("2026-09-19");
  });

  it("the summary matches what was actually written", () => {
    const io = seeded();
    runBuildPages(io, ROOT, ["about.md"], "2026-09-19");
    expect(io.logs.join("\n")).toContain("wrote 2 trek page(s)");
    expect(io.logs.join("\n")).toContain("about, data");
  });

  it("is a clean rebuild — a page for a scrubbed record disappears", () => {
    const io = seeded();
    io.writeFile(`${P.outDir}/gone-hill/index.html`, "<html>stale</html>");
    runBuildPages(io, ROOT, ["about.md"], "2026-09-19");
    expect(io.files.has(`${P.outDir}/gone-hill/index.html`)).toBe(false);
  });

  it("redirects a merged record's old URL to the page its hill is on now (spec 31)", () => {
    const at = (metres: number) => 12.6 + metres / 111_195;
    const entry = (id: string, lat: number, name = "kumara-parvatha") => ({
      id,
      lat,
      lng: 75.6,
      name,
    });
    const io = memoryIO({
      ...FONT_ASSETS,
      [P.treks]: JSON.stringify(TREKS),
      [P.slugs]: JSON.stringify({
        skandagiri: { id: "skandagiri", lat: 13, lng: 77, name: "skandagiri" },
        "kumara-parvatha": entry("gn-1", 12.6),
        "merged-one": entry("wd-Q1", at(290)),
        "too-far": entry("wd-Q2", at(320)),
        "other-name": entry("wd-Q3", at(10), "pushpagiri"),
      }),
      [`${P.contentDir}/about.md`]: ABOUT,
    });
    runBuildPages(io, ROOT, ["about.md"], "2026-09-19");
    const html = io.files.get(`${P.outDir}/merged-one/index.html`)!;
    expect(html).toContain("url=https://vivekanandba.github.io/trailward/t/kumara-parvatha/");
    expect(parseTrekPage(html).canonical).toMatch(/\/t\/kumara-parvatha\/$/);
    expect(io.files.has(`${P.outDir}/too-far/index.html`)).toBe(false);
    expect(io.files.has(`${P.outDir}/other-name/index.html`)).toBe(false);
    // The surviving page itself is untouched by the redirect.
    expect(io.files.get(`${P.outDir}/kumara-parvatha/index.html`)).toContain("Kumara Parvatha");
  });

  it("cleans a path the CALLER CANNOT CHOOSE (CON-PROC-006)", () => {
    // The earlier version of this test passed an outDir and a repoRoot and
    // checked they matched — which constrains nothing, because the same caller
    // picked both. The guard is now that `/dist/t` is not the caller's to name:
    // whatever root they pass, the suffix is derived.
    for (const root of ["/a", "/b/c", "/repo/"]) {
      expect(pagePathsFor(root).outDir).toMatch(/\/dist\/t$/);
    }
    expect(pagePathsFor("/repo/").outDir).toBe("/repo/dist/t");

    for (const bad of ["relative/repo", "", "/repo/../etc"]) {
      expect(() => runBuildPages(seeded(), bad, ["about.md"]), bad).toThrow(/refusing to clean/);
    }
  });

  it("passes the REPO ROOT as the containment root, not something permissive", () => {
    // Asserting the guard directly does not pin this: /repo/dist/t is inside
    // "/" as well, so changing the argument to "/" — which disables
    // containment for every other path — is invisible unless the argument
    // itself is captured.
    const io = seeded();
    const calls: Array<[string, string]> = [];
    const spy = {
      ...io,
      removeDir: (path: string, within: string) => {
        calls.push([path, within]);
        io.removeDir(path, within);
      },
    };
    runBuildPages(spy, ROOT, ["about.md"], "2026-09-19");
    expect(calls).toEqual([["/repo/dist/t", "/repo"]]);
  });

  it("writes to the LITERAL expected locations, not wherever pagePathsFor says", () => {
    // Every other expectation here derives its paths from pagePathsFor, so
    // changing distDir to "/repo/dist-oops" left the whole suite green while
    // /about/, /sources/ and /data/ shipped outside dist/ and 404'd in
    // production. These literals are the only thing pinning the contract.
    const p = pagePathsFor("/repo");
    expect(p).toEqual({
      treks: "/repo/src/data/treks.json",
      slugs: "/repo/scripts/pages/slugs.json",
      outDir: "/repo/dist/t",
      distDir: "/repo/dist",
      contentDir: "/repo/content",
    });

    const io = seeded();
    runBuildPages(io, ROOT, ["about.md"], "2026-09-19");
    expect(io.files.has("/repo/dist/t/skandagiri/index.html")).toBe(true);
    expect(io.files.has("/repo/dist/about/index.html")).toBe(true);
    expect(io.files.has("/repo/dist/data/index.html")).toBe(true);
  });

  it("refuses an authored page that collides with a generated slug", () => {
    // content/data.md used to be rendered and then overwritten by the
    // generated /data/ page: the author's words vanished, the build reported
    // success, and the slug appeared twice in the summary.
    const io = seeded();
    io.writeFile("/repo/content/data.md", ABOUT);
    expect(() => runBuildPages(io, ROOT, ["about.md", "data.md"], "2026-09-19")).toThrow(
      /collides with the generated \/data\//,
    );
  });

  it("refuses to ship when content/ exists but holds no markdown", () => {
    // listDir returns [] for an empty directory, so the missing-directory
    // guard does not fire. Without this the build exits 0 having written only
    // /data/ while the sitemap still advertises /about/ and /sources/.
    const io = memoryIO({
      ...FONT_ASSETS,
      [P.treks]: JSON.stringify(TREKS),
      "/repo/content/": "",
    });
    expect(() => runBuildPages(io, ROOT, [], "2026-09-19")).toThrow(/no content/);
  });

  it("wires the DERIVED nav into every page it writes", () => {
    // The renderer's own tests cover the nav, but nothing covered the seam
    // from contentSlugs into it: dropping the argument left every suite green
    // while every shipped footer lost its links.
    const io = seeded();
    io.writeFile(`${P.contentDir}/sources.md`, ABOUT);
    runBuildPages(io, ROOT, ["about.md", "sources.md"], "2026-09-19");
    for (const page of ["about", "sources", "data"]) {
      const html = io.files.get(`${P.distDir}/${page}/index.html`)!;
      expect(html, page).toContain('href="/trailward/about/"');
      expect(html, page).toContain('href="/trailward/sources/"');
      expect(html, page).toContain('href="/trailward/data/"');
    }
  });

  it("the nav FOLLOWS the listing — a renamed page renames the links", () => {
    const io = memoryIO({
      ...FONT_ASSETS,
      [P.treks]: JSON.stringify(TREKS),
      [`${P.contentDir}/faq.md`]: ABOUT,
    });
    runBuildPages(io, ROOT, ["faq.md"], "2026-09-19");
    const html = io.files.get(`${P.distDir}/faq/index.html`)!;
    expect(html).toContain('href="/trailward/faq/"');
    expect(html).not.toContain('href="/trailward/about/"');
    // The generated /data/ page must not link to a sources page that is gone
    // — and must still read as a sentence. Asserting only the link's absence
    // pinned "offered under the ODbL;" with nothing after the semicolon.
    const data = io.files.get(`${P.distDir}/data/index.html`)!;
    expect(data).not.toContain("/trailward/sources/");
    expect(data).toContain("offered under the ODbL.");
    expect(data).not.toMatch(/ODbL;\s*(<|$)/);
  });

  it("emits version.json carrying the sha the deploy check compares against", () => {
    // The reader (check-deploy) is tested against a versionFile() it builds
    // itself, so without this the two sides could drift together and the only
    // symptom would be a post-deploy 404 blamed on the CDN (CON-COV-003).
    const io = seeded();
    runBuildPages(io, ROOT, ["about.md"], "2026-09-19", "abc123", "2026-09-21T00:00:00.000Z");
    const written = JSON.parse(io.files.get(`${P.distDir}/version.json`)!);
    expect(written.sha).toBe("abc123");
    expect(written.builtAt).toBe("2026-09-21T00:00:00.000Z");
    // The live check's sample (spec 44 R1): gn-1 lives at kumara-parvatha/;
    // skandagiri's slug equals its id, so it is never sampled.
    expect(written.jsonLdSample).toEqual(["t/kumara-parvatha/"]);
  });

  it("refuses to build when no page qualifies for the JSON-LD sample (spec 44 R1)", () => {
    // Only slug == id pages: the live check could only fail, after publishing.
    const io = memoryIO({
      ...FONT_ASSETS,
      [P.treks]: JSON.stringify([TREKS[0]]),
      [`${P.contentDir}/about.md`]: ABOUT,
    });
    io.writeFile(`${P.outDir}/skandagiri/index.html`, "GOOD PREVIOUS BUILD");
    expect(() => runBuildPages(io, ROOT, ["about.md"], "2026-09-19")).toThrow(
      /no page qualifies for the JSON-LD sample/,
    );
    expect(io.files.get(`${P.outDir}/skandagiri/index.html`)).toBe("GOOD PREVIOUS BUILD");
  });

  it("says when the JSON-LD sample is missing a kind, rather than shrinking silently", () => {
    const io = seeded();
    runBuildPages(io, ROOT, ["about.md"], "2026-09-19");
    expect(io.logs.join("\n")).toContain("the JSON-LD sample has no d12- page");
  });

  it("a malformed RECORD cannot half-wipe dist/t either", () => {
    // renderTrekPage reaches trek.lat.toFixed(4) unguarded, and `npm run
    // build` never runs validateDataset — validate:data is a separate CI job.
    // So one hand-edited record threw a raw TypeError after the clean.
    const broken = [...TREKS, { ...TREKS[0], id: "broken", name: "Broken", lat: null }];
    const io = memoryIO({
      ...FONT_ASSETS,
      [P.treks]: JSON.stringify(broken),
      [`${P.contentDir}/about.md`]: ABOUT,
    });
    io.writeFile(`${P.outDir}/skandagiri/index.html`, "GOOD PREVIOUS BUILD");
    expect(() => runBuildPages(io, ROOT, ["about.md"], "2026-09-19")).toThrow();
    expect(io.files.get(`${P.outDir}/skandagiri/index.html`)).toBe("GOOD PREVIOUS BUILD");
  });

  it("a REFUSAL destroys nothing — the previous build survives intact", () => {
    // The refusals used to run after io.removeDir, so `git mv content/about.md
    // content/data.md && npm run build:pages` exited 1 having already wiped
    // dist/t and rewritten the content pages. Anything then serving dist/
    // (vite preview, a manual gh-pages push) shipped the half-built tree.
    const cases: Array<[string, string[]]> = [
      ["collision", ["about.md", "data.md"]],
      ["reserved t", ["about.md", "t.md"]],
      ["bad name", ["about.md", ".md"]],
      ["malformed frontmatter", ["about.md", "broken.md"]],
      ["bad markdown body", ["about.md", "zbadbody.md"]],
    ];
    for (const [label, listing] of cases) {
      const io = seeded();
      io.writeFile(`${P.contentDir}/data.md`, ABOUT);
      io.writeFile(`${P.contentDir}/t.md`, ABOUT);
      io.writeFile(`${P.contentDir}/.md`, ABOUT);
      io.writeFile(`${P.contentDir}/broken.md`, "no frontmatter here");
      // renderMarkdown throws by design on an http:// link. Parsing early but
      // RENDERING late still wiped dist/ before this could refuse — and prose
      // is edited constantly while filenames rarely are.
      io.writeFile(
        `${P.contentDir}/zbadbody.md`,
        ["---", "title: Bad", "description: d", "---", "", "[x](http://example.com)"].join("\n"),
      );
      io.writeFile(`${P.outDir}/skandagiri/index.html`, "GOOD PREVIOUS BUILD");
      io.writeFile(`${P.distDir}/about/index.html`, "GOOD PREVIOUS ABOUT");

      expect(() => runBuildPages(io, ROOT, listing, "2026-09-19"), label).toThrow();
      expect(io.files.get(`${P.outDir}/skandagiri/index.html`), label).toBe("GOOD PREVIOUS BUILD");
      expect(io.files.get(`${P.distDir}/about/index.html`), label).toBe("GOOD PREVIOUS ABOUT");
    }
  });

  it("refuses a file named .md instead of overwriting the SPA entry point", () => {
    // ".md".endsWith(".md") is true and the slug is "", so this wrote
    // dist//index.html — which POSIX collapses onto dist/index.html, silently
    // replacing the app itself, exit 0.
    const io = seeded();
    io.writeFile(`${P.contentDir}/.md`, ABOUT);
    expect(() => runBuildPages(io, ROOT, ["about.md", ".md"], "2026-09-19")).toThrow(
      /not a usable page name/,
    );
    expect(io.files.has(`${P.distDir}/index.html`)).toBe(false);
  });

  it("emits content pages in a stable order regardless of listing order", () => {
    // readdir order is not guaranteed, and these artefacts are committed.
    const forward = seeded();
    forward.writeFile(`${P.contentDir}/sources.md`, ABOUT);
    const reverse = seeded();
    reverse.writeFile(`${P.contentDir}/sources.md`, ABOUT);
    const a = runBuildPages(forward, ROOT, ["about.md", "sources.md"], "2026-09-19");
    const b = runBuildPages(reverse, ROOT, ["sources.md", "about.md"], "2026-09-19");
    expect(b.content).toEqual(a.content);
    expect(a.content).toEqual(["about", "sources", "data"]);
  });

  it("fails the build on malformed content rather than shipping a broken page", () => {
    const io = seeded();
    io.writeFile(`${P.contentDir}/bad.md`, "no frontmatter here");
    expect(() => runBuildPages(io, ROOT, ["about.md", "bad.md"], "2026-09-19")).toThrow(/bad\.md/);
  });

  it("is byte-stable across runs for the same input", () => {
    const a = seeded();
    const b = seeded();
    runBuildPages(a, ROOT, ["about.md"], "2026-09-19");
    runBuildPages(b, ROOT, ["about.md"], "2026-09-19");
    expect([...b.files.entries()].sort()).toEqual([...a.files.entries()].sort());
  });
});

describe("build-pages social cards (spec 35 §E, spec 44 R17)", () => {
  it("gives a curated page its own card and points its og:image at it", () => {
    const io = seeded();
    runBuildPages(io, ROOT, ["about.md"], "2026-10-31");
    const png = io.bytes.get("/repo/dist/t/skandagiri/card.png");
    expect(png && [...png.subarray(0, 4)]).toEqual([137, 80, 78, 71]);
    expect(io.files.get("/repo/dist/t/skandagiri/index.html")).toContain(
      'property="og:image" content="https://vivekanandba.github.io/trailward/t/skandagiri/card.png"',
    );
  });

  it("leaves a page outside the carded set on the global card", () => {
    const io = seeded();
    runBuildPages(io, ROOT, ["about.md"], "2026-10-31");
    expect(io.bytes.has("/repo/dist/t/kumara-parvatha/card.png")).toBe(false);
    expect(io.files.get("/repo/dist/t/kumara-parvatha/index.html")).toContain(
      'content="https://vivekanandba.github.io/trailward/icons/og.png"',
    );
  });

  it("removes a card whose page is gone, with the clean rebuild", () => {
    const io = seeded();
    io.writeFile("/repo/dist/t/old/card.png", new Uint8Array([1, 2, 3]));
    runBuildPages(io, ROOT, ["about.md"], "2026-10-31");
    expect(io.bytes.has("/repo/dist/t/old/card.png")).toBe(false);
  });
});

describe("build-pages gives every page the app's bundled type (spec 08)", () => {
  it("declares Inter at the build's hashed asset paths on trek and content pages", () => {
    const io = seeded();
    runBuildPages(io, ROOT, ["about.md"], "2026-10-31");
    for (const page of [
      "/repo/dist/t/skandagiri/index.html",
      "/repo/dist/about/index.html",
      "/repo/dist/data/index.html",
    ]) {
      const html = io.files.get(page)!;
      expect(html, page).toContain('url("/trailward/assets/inter-latin-var-t.woff2")');
      expect(html, page).toContain('url("/trailward/assets/inter-latin-ext-var-t.woff2")');
      expect(html, page).toMatch(/font:16px\/1\.\d Inter,system-ui/);
    }
  });

  it("refuses, before writing anything, when the app build left no Inter faces", () => {
    const io = seeded();
    io.files.delete("/repo/dist/assets/inter-latin-ext-var-t.woff2");
    io.writeFile(`${P.outDir}/old/index.html`, "GOOD PREVIOUS BUILD");
    expect(() => runBuildPages(io, ROOT, ["about.md"], "2026-10-31")).toThrow(/inter-latin-ext/);
    expect(io.files.get(`${P.outDir}/old/index.html`)).toBe("GOOD PREVIOUS BUILD");
  });
});
