import { describe, it, expect, vi } from "vitest";
import {
  parseNameIssueBody,
  validateSuggestion,
  applyToData,
  triageIssues,
  closeApplied,
  listSuggestions,
  verdictReply,
  quoted,
  checkerFor,
  CHECK_BUDGET_MS,
  type HumanNames,
} from "./apply-name-issues";
import type { Evidence, Verdict } from "./sources/namecheck";

const FORM_BODY = `### Pin id

d12-2947-1901-246-99

### Coordinates

12.77849, 79.09830

### Suggested name

Bilikal Betta

### Notes (optional)

_No response_`;

describe("parseNameIssueBody", () => {
  it("extracts pin id and name from an issue-form body", () => {
    expect(parseNameIssueBody(FORM_BODY)).toEqual({
      pinId: "d12-2947-1901-246-99",
      name: "Bilikal Betta",
    });
  });

  it("returns undefined when either required field is missing or blank", () => {
    expect(parseNameIssueBody("### Pin id\n\nd12-1-1-1-1\n")).toBeUndefined();
    expect(
      parseNameIssueBody("### Pin id\n\n_No response_\n\n### Suggested name\n\nX Hill"),
    ).toBeUndefined();
    expect(parseNameIssueBody("free text, no form")).toBeUndefined();
  });
});

describe("validateSuggestion", () => {
  const known = new Set(["d12-2947-1901-246-99"]);

  it("accepts a well-formed suggestion for a known pin", () => {
    expect(
      validateSuggestion({ pinId: "d12-2947-1901-246-99", name: "Bilikal Betta" }, known),
    ).toBeUndefined();
  });

  it("rejects unknown pins, malformed ids, and bad names", () => {
    expect(validateSuggestion({ pinId: "d12-0-0-0-0", name: "X Hill" }, known)).toMatch(
      /isn't in the current/,
    );
    expect(validateSuggestion({ pinId: "gn-123", name: "X Hill" }, known)).toMatch(
      /doesn't look like/,
    );
    expect(validateSuggestion({ pinId: "d12-2947-1901-246-99", name: "Xy" }, known)).toMatch(
      /3–60/,
    );
    expect(
      validateSuggestion({ pinId: "d12-2947-1901-246-99", name: "Unnamed thing" }, known),
    ).toMatch(/Unnamed/);
    expect(
      validateSuggestion({ pinId: "d12-2947-1901-246-99", name: "<b>Betta</b>" }, known),
    ).toMatch(/one script/);
  });

  it("quotes a hostile pin id so that nothing in it is markup or a mention", () => {
    const e = validateSuggestion({ pinId: "x` @owner **b** <!-- `", name: "X Hill" }, known);
    expect(e).toContain("pin id `x @owner **b** <!--` doesn't");
    expect(quoted("a\u202Eb\n\nc " + "z".repeat(99))).toBe("`a b c " + "z".repeat(74) + "`");
  });
});

describe("applyToData", () => {
  const summit = {
    id: "d12-1-2-3-4",
    name: "Unnamed peak (~500 m)",
    lat: 13,
    lng: 77,
    elevationM: 500,
    reliefM: 150,
    prominenceProxyM: 100,
    meanSlopeDeg: 10,
    terrainConfidence: 0.9,
    discoveryScore: 0.7,
    estimatedDifficulty: "Moderate" as const,
  };
  const trek = {
    id: "d12-1-2-3-4",
    name: "Unnamed peak (~500 m)",
    lat: 13,
    lng: 77,
    cityId: "bangalore",
    tier: "discovery" as const,
    detected: true,
    sources: [],
    verified: false,
  };
  const names = { "d12-1-2-3-4": { name: "Bilikal Betta", issue: 57 } };

  it("renames matching summits and their trek records with provenance", () => {
    const out = applyToData([summit], [trek], names);
    expect(out.summits[0].name).toBe("Bilikal Betta");
    expect(out.summits[0].inferredFrom).toContain("issue #57");
    expect(out.treks[0].name).toBe("Bilikal Betta");
    expect(out.treks[0].highlights).toBe("Named by the community via issue #57.");
  });

  it("says which sources bear the name out, and links them", () => {
    const evidence = [
      {
        source: "OpenStreetMap",
        url: "https://osm/1",
        name: "B",
        distanceM: 9,
        checkedOn: "2026-12-27",
      },
      { source: "Wikidata", url: "https://wd/2", name: "B", distanceM: 9, checkedOn: "2026-12-27" },
    ] as Evidence[];
    const named = { "d12-1-2-3-4": { name: "Bilikal Betta", issue: 57, evidence } };
    const out = applyToData([summit], [{ ...trek, sources: ["https://topo/x"] }], named);
    expect(out.treks[0].highlights).toBe(
      "Named by the community via issue #57; OpenStreetMap and Wikidata had the name on 2026-12-27.",
    );
    expect(out.treks[0].sources).toEqual(["https://topo/x", "https://osm/1", "https://wd/2"]);
    // Applied again on every run: the links must not pile up.
    expect(applyToData(out.summits, out.treks, named).treks[0].sources).toHaveLength(3);
  });

  it("leaves unmatched records untouched (same object identity)", () => {
    const other = { ...trek, id: "gn-9" };
    const out = applyToData([{ ...summit, id: "d12-9-9-9-9" }], [other], names);
    expect(out.summits[0].name).toBe("Unnamed peak (~500 m)");
    expect(out.treks[0]).toBe(other);
  });
});

// Issue #99: an issue is thanked and closed only once its rename has landed.
// Triage runs before the data is committed; if landing is then refused, the
// rename is discarded, and a closed issue would say it had been applied.
describe("triageIssues / closeApplied", () => {
  const PIN = "d12-2947-1901-246-99";
  const EVIDENCE: Evidence[] = [
    {
      source: "OpenStreetMap",
      url: "https://www.openstreetmap.org/node/1",
      name: "Bilikal Betta",
      distanceM: 40,
      checkedOn: "2026-12-27",
    },
  ];
  const OK: Verdict = { status: "corroborated", evidence: EVIDENCE };
  const NOT_FOUND: Verdict = { status: "not_found", nearMisses: [] };
  /** GitHub with a memory: comments posted come back when they are listed. */
  const fakeGh = () => {
    const calls: string[][] = [];
    const comments: { login: string; body: string }[] = [];
    const gh = (args: string[]) => {
      if (args.includes("--paginate")) return comments.map((c) => JSON.stringify(c)).join("\n");
      calls.push(args);
      if (args[1].endsWith("/comments")) {
        comments.push({ login: "github-actions[bot]", body: args[3].slice("body=".length) });
      }
      return "";
    };
    return { calls, comments, gh };
  };
  const issue = (number: number, body = FORM_BODY) => ({ number, title: "name", body });
  const triage = (
    issues: ReturnType<typeof issue>[],
    gh: (a: string[]) => string,
    verdict: Verdict | ((name: string) => Verdict),
    names: HumanNames = {},
    now?: () => number,
  ) =>
    triageIssues(issues, new Set([PIN]), names, gh, "o/r", {
      check: (s) => Promise.resolve(typeof verdict === "function" ? verdict(s.name) : verdict),
      now,
    });

  it("records a corroborated name with its evidence, leaving its issue alone", async () => {
    const { calls, gh } = fakeGh();
    const names: HumanNames = {};
    const applied = await triage([issue(7)], gh, OK, names);
    expect(applied).toEqual([{ issue: 7, pinId: PIN, name: "Bilikal Betta" }]);
    expect(names[PIN]).toEqual({ name: "Bilikal Betta", issue: 7, evidence: EVIDENCE });
    expect(calls).toEqual([]);
  });

  it("asks for what is missing on an invalid suggestion, once", async () => {
    const { calls, gh } = fakeGh();
    const bad = issue(8, "no form here");
    await triage([bad], gh, OK);
    expect(calls.map((c) => c[1])).toEqual([
      "repos/o/r/issues/8/labels",
      "repos/o/r/issues/8/comments",
    ]);
    await triage([bad], gh, OK);
    expect(calls).toHaveLength(2);
  });

  it("answers a name it can't find once, and again only when the answer changes", async () => {
    const { calls, gh } = fakeGh();
    const names: HumanNames = {};
    expect(await triage([issue(7)], gh, NOT_FOUND, names)).toEqual([]);
    expect(names).toEqual({});
    await triage([issue(7)], gh, NOT_FOUND);
    expect(calls.filter((c) => c[1].endsWith("/comments"))).toHaveLength(1);
    const near = { url: "https://x/1", source: "Wikidata" as const, why: "it is 3.0 km away" };
    await triage([issue(7)], gh, { status: "not_found", nearMisses: [near] });
    await triage([issue(7)], gh, NOT_FOUND);
    expect(calls.filter((c) => c[1].endsWith("/comments"))).toHaveLength(3);
  });

  it("is not silenced by someone else's copy of its marker", async () => {
    const { calls, comments, gh } = fakeGh();
    await triage([issue(7)], gh, NOT_FOUND);
    comments[0].login = "someone";
    await triage([issue(7)], gh, NOT_FOUND);
    expect(calls.filter((c) => c[1].endsWith("/comments"))).toHaveLength(2);
  });

  it("says nothing on the issue when a source did not answer", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { calls, gh } = fakeGh();
    const v: Verdict = { status: "could_not_check", unreachable: ["OpenStreetMap"] };
    expect(await triage([issue(7)], gh, v)).toEqual([]);
    expect(calls).toEqual([]);
    expect(log.mock.calls.flat().join("\n")).toMatch(/::warning::1 name suggestion/);
    log.mockRestore();
  });

  it("stops starting lookups when the time is up, and starts elsewhere next week", async () => {
    const { gh } = fakeGh();
    const week = 7 * 86_400_000;
    const checkedIn = async (weekNo: number): Promise<string[]> => {
      const seen: string[] = [];
      let t = weekNo * week;
      const issues = ["One Betta", "Two Betta", "Three Betta"].map((n, i) =>
        issue(i + 1, FORM_BODY.replace("Bilikal Betta", n)),
      );
      const check = (name: string): Verdict => {
        seen.push(name);
        t += CHECK_BUDGET_MS / 2;
        return OK;
      };
      await triage(issues, gh, check, {}, () => t);
      return seen;
    };
    expect(await checkedIn(3)).toEqual(["One Betta", "Two Betta"]);
    expect(await checkedIn(4)).toEqual(["Two Betta", "Three Betta"]);
  });

  it("thanks and closes each applied issue", () => {
    const { calls, gh } = fakeGh();
    closeApplied([{ issue: 7, pinId: PIN, name: "Bilikal Betta" }], gh, "o/r");
    // Closed before thanked: a failed comment must not mean a second thanks.
    expect(calls).toEqual([
      ["api", "--method", "PATCH", "repos/o/r/issues/7", "-f", "state=closed"],
      [
        "api",
        "repos/o/r/issues/7/comments",
        "-f",
        "body=Applied — this pin is now named **Bilikal Betta** on the map (next deploy). Thank you!",
      ],
    ]);
  });

  it("answers an earlier suggestion for the same pin as superseded, never as applied", async () => {
    const { calls, gh } = fakeGh();
    const names: HumanNames = {};
    const second = FORM_BODY.replace("Bilikal Betta", "Bilikal Hill");
    // The API lists newest first; the latest suggestion is the one that stands.
    const applied = await triage([issue(9, second), issue(7)], gh, OK, names);
    expect(names[PIN]).toMatchObject({ name: "Bilikal Hill", issue: 9 });
    expect(applied).toEqual([
      { issue: 7, pinId: PIN, name: "Bilikal Betta", supersededBy: 9 },
      { issue: 9, pinId: PIN, name: "Bilikal Hill" },
    ]);
    closeApplied(applied, gh, "o/r");
    const bodies = calls.filter((c) => c[1].endsWith("/comments")).map((c) => c[3]);
    expect(bodies[0]).toMatch(/^body=Thank you! A later suggestion for this pin \(#9\)/);
    expect(bodies[0]).not.toMatch(/Bilikal Betta/);
    expect(bodies[1]).toMatch(/now named \*\*Bilikal Hill\*\*/);
  });

  it("does not let a later suggestion without evidence displace one that has it", async () => {
    const { gh } = fakeGh();
    const names: HumanNames = {};
    const later = FORM_BODY.replace("Bilikal Betta", "Prank Hill");
    const applied = await triage(
      [issue(7), issue(9, later)],
      gh,
      (n) => (n === "Prank Hill" ? NOT_FOUND : OK),
      names,
    );
    expect(applied).toEqual([{ issue: 7, pinId: PIN, name: "Bilikal Betta" }]);
    expect(names[PIN].issue).toBe(7);
  });

  it("points every earlier suggestion at the one that stands, not at another superseded one", async () => {
    const { gh } = fakeGh();
    const issues3 = [9, 7, 5].map((n) =>
      issue(n, FORM_BODY.replace("Bilikal Betta", `Bilikal ${n}`)),
    );
    const applied = await triage(issues3, gh, OK);
    expect(applied.map((a) => [a.issue, a.supersededBy])).toEqual([
      [5, 9],
      [7, 9],
      [9, undefined],
    ]);
  });
});

describe("listSuggestions", () => {
  it("reads every page, and finds suggestions filed without the label", () => {
    let asked: string[] = [];
    const rows = [
      { number: 1, title: "a", body: FORM_BODY, labels: ["name-suggestion"] },
      { number: 2, title: "b", body: FORM_BODY.replace(/\n/g, "\r\n"), labels: [] },
      { number: 3, title: "c", body: null, labels: ["name-suggestion"] },
      { number: 4, title: "d", body: "A bug", labels: ["bug"] },
      { number: 5, title: "e", body: null, labels: [] },
    ];
    const gh = (args: string[]) => ((asked = args), rows.map((r) => JSON.stringify(r)).join("\n"));
    expect(listSuggestions(gh, "o/r").map((i) => i.number)).toEqual([1, 2, 3]);
    expect(asked).toContain("--paginate");
    // The issues endpoint lists pull requests too.
    expect(asked.at(-1)).toContain("select(.pull_request | not)");
    expect(listSuggestions(() => "", "o/r")).toEqual([]);
  });
});

describe("verdictReply", () => {
  const at = (name: string) => ({
    source: "OpenStreetMap" as const,
    url: "https://www.openstreetmap.org/node/1",
    name,
    distanceM: 40,
  });

  it("says what evidence would help when a name isn't on record", () => {
    const text = verdictReply("Bilikal Betta", {
      status: "not_found",
      nearMisses: [{ url: "https://w/Q1", source: "Wikidata", why: "it is 3.0 km away" }],
    })!;
    expect(text).toContain("- Wikidata https://w/Q1: it is 3.0 km away");
    expect(text).toMatch(/link to that record/);
  });

  it("shows both names in a dispute, quoting what the source holds", () => {
    const text = verdictReply("Bilikal Betta", {
      status: "contradicted",
      others: [at("Kari `@owner` Gudda")],
      matches: [at("Bilikal")],
    })!;
    expect(text).toContain("`Kari @owner Gudda`, 40 m from the pin");
    expect(text).toContain("`Bilikal`, 40 m from the pin");
  });

  it("explains the wait for a fresh entry, and stays silent on the rest", () => {
    expect(verdictReply("B", { status: "too_new", matches: [at("B")] })).toMatch(/30 days/);
    expect(verdictReply("B", { status: "corroborated", evidence: [] })).toBeUndefined();
    expect(verdictReply("B", { status: "could_not_check", unreachable: [] })).toBeUndefined();
  });
});

describe("checkerFor", () => {
  it("looks from the pin's own position, with its neighbours and the linked ids", async () => {
    const at = (id: string, lat: number) =>
      ({ id, name: "Unnamed", lat, lng: 77, elevationM: 900 }) as Parameters<
        typeof checkerFor
      >[0][number];
    const list = [at("a", 13), at("near", 13.005), at("far", 13.02)];
    const look = vi.fn(() => Promise.resolve<Verdict>({ status: "not_found", nearMisses: [] }));
    await checkerFor(list, look)(
      { pinId: "a", name: "X Hill" },
      "https://www.wikidata.org/wiki/Q5",
    );
    expect(look).toHaveBeenCalledWith("X Hill", list[0], {
      links: { osm: [], items: ["Q5"], articles: [] },
      neighbours: [list[1]],
    });
  });
});
