import { describe, it, expect, vi } from "vitest";
import { applyLatinNames, parseOsmSummits, parseWikidataSummits } from "./extrasummits";
import { dedupeExtras, fetchOsmBox, assertSweepComplete } from "../build-summits-extra";
import type { fetchOverpass } from "./overpass";

describe("parseOsmSummits (spec 31)", () => {
  it("keeps named nodes with a plausible elevation, drops the rest", () => {
    const json = {
      elements: [
        { type: "node", id: 1, lat: 12.5, lon: 77.2, tags: { name: "Bilikal Betta", ele: "1273" } },
        { type: "node", id: 2, lat: 12.6, lon: 77.3, tags: { ele: "900" } }, // unnamed
        { type: "node", id: 3, lat: 12.7, lon: 77.4, tags: { name: "Junk Ele", ele: "12000ft" } },
        { type: "way", id: 4, tags: { name: "A ridge way" } }, // not a node
      ],
    };
    const out = parseOsmSummits(json);
    expect(out.map((s) => s.fullId)).toEqual(["osmx-1", "osmx-3"]);
    expect(out[0]).toMatchObject({ name: "Bilikal Betta", elevationM: 1273 });
    expect(out[1].elevationM).toBeUndefined(); // "12000ft" is not a metres number
    expect(out[0].sourceUrl).toBe("https://www.openstreetmap.org/node/1");
  });

  it("shows the source's own Latin name and keeps the original script beside it", () => {
    const at = (id: number, tags: Record<string, string>) => ({
      type: "node",
      id,
      lat: 19.6,
      lon: 73.7,
      tags,
    });
    const out = parseOsmSummits({
      elements: [
        at(1, { name: "कळसूबाई", "name:en": "Kalsubai" }),
        at(2, { name: "ಕೋಟೆ ಬೆಟ್ಟ", int_name: "Kote Betta" }),
        at(3, { name: "बेनाम" }), // no Latin name in the source: kept as it is
        at(4, { name: "Anai Mudi", "name:en": "Anamudi" }), // already Latin: not ours to pick
        at(5, { name: "ಬೆಟ್ಟ", "name:en": "ಬೆಟ್ಟ" }), // name:en is not Latin either
      ],
    });
    expect(out.map((s) => [s.name, s.altNames])).toEqual([
      ["Kalsubai", ["कळसूबाई"]],
      ["Kote Betta", ["ಕೋಟೆ ಬೆಟ್ಟ"]],
      ["बेनाम", undefined],
      ["Anai Mudi", undefined],
      ["ಬೆಟ್ಟ", undefined],
    ]);
  });

  it("renames kept summits from their nodes, and touches nothing it has no name for", () => {
    const kept = (id: number, name: string) =>
      ({ id: String(id), fullId: `osmx-${id}`, name, lat: 1, lng: 2, sourceUrl: "u" }) as never;
    const out = applyLatinNames(
      [kept(1, "कळसूबाई"), kept(2, "बेनाम"), kept(3, "甲塘日"), kept(4, "Old")],
      {
        elements: [
          { id: 1, tags: { name: "कळसूबाई", "name:en": "Kalsubai" } },
          { id: 2, tags: { name: "बेनाम" } },
          { id: 3, tags: { name: "Jadhang", "name:zh": "甲塘日" } }, // renamed since the sweep
          { id: 4, tags: { name: "New" } }, // already readable: a re-sweep's business
        ],
      },
    );
    expect(out.map((s) => [s.name, s.altNames])).toEqual([
      ["Kalsubai", ["कळसूबाई"]],
      ["बेनाम", undefined],
      ["Jadhang", ["甲塘日"]],
      ["Old", undefined],
    ]);
  });

  it("returns [] on a malformed response", () => {
    expect(parseOsmSummits({ remark: "timeout" })).toEqual([]);
  });
});

describe("parseWikidataSummits (spec 31)", () => {
  it("parses WKT coordinates (lng-first) and skips label-less items", () => {
    const json = {
      results: {
        bindings: [
          {
            item: { value: "http://www.wikidata.org/entity/Q123" },
            itemLabel: { value: "Kumara Parvatha" },
            coord: { value: "Point(75.6 12.66)" },
            ele: { value: "1712" },
          },
          {
            item: { value: "http://www.wikidata.org/entity/Q456" },
            itemLabel: { value: "Q456" }, // bare Q-id = no real label
            coord: { value: "Point(76 13)" },
          },
        ],
      },
    };
    const out = parseWikidataSummits(json);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      fullId: "wd-Q123",
      name: "Kumara Parvatha",
      lat: 12.66,
      lng: 75.6,
      elevationM: 1712,
      sourceUrl: "https://www.wikidata.org/wiki/Q123",
    });
  });
});

describe("dedupeExtras", () => {
  it("keeps the first summit in a ~250 m cell and later ones elsewhere", () => {
    const mk = (fullId: string, lat: number, lng: number) =>
      ({ id: fullId, fullId, name: "x", lat, lng, sourceUrl: "u" }) as never;
    const out = dedupeExtras([
      mk("osmx-1", 12.5, 77.2),
      mk("wd-Q1", 12.5001, 77.2001), // same summit from Wikidata — dropped
      mk("wd-Q2", 12.55, 77.25), // far away — kept
    ]);
    expect(out.map((s: { fullId: string }) => s.fullId)).toEqual(["osmx-1", "wd-Q2"]);
  });

  it("keeps two summits 400 m apart, and drops one 240 m away (a distance, not a grid)", () => {
    // 0.0025° cells rejected anything in the next cell: up to ~780 m on the
    // diagonal, where the rule says 250 m.
    const mk = (fullId: string, lat: number) =>
      ({ id: fullId, fullId, name: fullId, lat, lng: 77.2, sourceUrl: "u" }) as never;
    const m = (metres: number) => metres / 111_195;
    const out = dedupeExtras([mk("a", 12.5), mk("b", 12.5 + m(400)), mk("c", 12.5 - m(240))]);
    expect(out.map((s: { fullId: string }) => s.fullId)).toEqual(["a", "b"]);
  });

  it("drops repeated ids even when their coordinates disagree (multi-P625 items)", () => {
    const mk = (fullId: string, lat: number, lng: number) =>
      ({ id: fullId, fullId, name: "x", lat, lng, sourceUrl: "u" }) as never;
    const out = dedupeExtras([mk("wd-Q9", 12.5, 77.2), mk("wd-Q9", 12.9, 77.9)]);
    expect(out).toHaveLength(1);
  });
});

describe("fetchOsmBox error paths (spec 31)", () => {
  const node = (id: number, lng: number) => ({
    type: "node",
    id,
    lat: 30,
    lon: lng,
    tags: { name: `Peak ${id}` },
  });

  it("splits a failing box in half and merges both halves", async () => {
    const fetchImpl = vi.fn(async (query: string) => {
      // The full band (68–97.5) fails; each half succeeds with one node.
      if (query.includes("(30,68,32,97.5)")) throw new Error("HTTP 504");
      if (query.includes("(30,68,32,82.75)")) return { elements: [node(1, 70)] };
      return { elements: [node(2, 90)] };
    }) as unknown as typeof fetchOverpass;
    const out = await fetchOsmBox(30, 32, 68, 97.5, 0, fetchImpl);
    expect(out.map((s) => s.fullId)).toEqual(["osmx-1", "osmx-2"]);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("gives up after two levels of splitting so a dead source fails the build", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("HTTP 504");
    }) as unknown as typeof fetchOverpass;
    await expect(fetchOsmBox(30, 32, 68, 97.5, 0, fetchImpl)).rejects.toThrow("504");
  });
});

describe("assertSweepComplete (spec 31 — no silent caps)", () => {
  it("passes at/above 95% and on over-fetch (multi-P625 rows)", () => {
    expect(() => assertSweepComplete(4353, 4353, "Wikidata")).not.toThrow();
    expect(() => assertSweepComplete(4200, 4353, "Wikidata")).not.toThrow();
    expect(() => assertSweepComplete(4400, 4353, "Wikidata")).not.toThrow();
  });

  it("fails on a material shortfall (the page-1-of-3 bug class)", () => {
    expect(() => assertSweepComplete(2000, 4353, "Wikidata")).toThrow(/incomplete/);
  });
});
