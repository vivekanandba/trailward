import { describe, it, expect } from "vitest";
import {
  DEFAULT_FILTERS,
  applyFilters,
  countByDifficulty,
  hiddenGemIds,
  highestInRange,
  ungradedHidden,
  type FilterState,
} from "./filters";
import { DEFAULT_ORIGIN, type Origin, type Trek } from "./trek";

const origin = DEFAULT_ORIGIN;

// Build a trek with sensible defaults; override per test. distanceKm is set
// explicitly so radius boundaries are exact (no haversine float fuzz).
function trek(over: Partial<Trek>): Trek {
  return {
    id: over.id ?? "t",
    name: over.name ?? "Trek",
    lat: 13,
    lng: 77,
    cityId: "bangalore",
    tier: "curated",
    sources: ["https://x"],
    verified: true,
    ...over,
  };
}

const filters = (over: Partial<FilterState> = {}): FilterState => ({ ...DEFAULT_FILTERS, ...over });

describe("DEFAULT_FILTERS", () => {
  it("returns the full set (no constraints active)", () => {
    const all = [trek({ id: "a", distanceKm: 10 }), trek({ id: "b", distanceKm: 20 })];
    expect(applyFilters(all, origin, DEFAULT_FILTERS)).toHaveLength(2);
  });

  it("has a 100 km default radius", () => {
    expect(DEFAULT_FILTERS.radiusKm).toBe(100);
  });
});

describe("applyFilters — radius", () => {
  const treks = [trek({ id: "near", distanceKm: 50 })];

  it("includes a trek exactly at the radius boundary", () => {
    expect(applyFilters(treks, origin, filters({ radiusKm: 50 }))).toHaveLength(1);
  });

  it("excludes a trek just beyond the radius", () => {
    expect(applyFilters(treks, origin, filters({ radiusKm: 49.999 }))).toHaveLength(0);
  });

  it("ignores Bengaluru's road distance from another origin (spec 44 row 16)", () => {
    // Skandagiri: 67.6 km by road from Bengaluru, ~176 km from Mysuru.
    const skandagiri = [trek({ id: "sk", lat: 13.4192, lng: 77.6836, distanceKm: 67.6 })];
    const mysuru: Origin = { id: "mysuru", name: "Mysuru", lat: 12.2958, lng: 76.6394 };
    expect(applyFilters(skandagiri, mysuru, filters({ radiusKm: 100 }))).toHaveLength(0);
  });

  it("falls back to haversine when distanceKm is absent", () => {
    const far = [trek({ id: "far", lat: 0, lng: 0 })]; // ~1500 km+ from Bengaluru
    expect(applyFilters(far, origin, filters({ radiusKm: 100 }))).toHaveLength(0);
  });
});

describe("applyFilters — AND composition", () => {
  it("requires all active filters to pass", () => {
    const treks = [
      trek({ id: "match", distanceKm: 30, difficulty: "Easy", nightTrek: true }),
      trek({ id: "wrong-diff", distanceKm: 30, difficulty: "Hard", nightTrek: true }),
      trek({ id: "no-night", distanceKm: 30, difficulty: "Easy", nightTrek: false }),
      trek({ id: "too-far", distanceKm: 200, difficulty: "Easy", nightTrek: true }),
    ];
    const out = applyFilters(
      treks,
      origin,
      filters({ radiusKm: 60, difficulties: ["Easy"], nightOnly: true }),
    );
    expect(out.map((t) => t.id)).toEqual(["match"]);
  });
});

describe("applyFilters — difficulty (unknown excluded only when active)", () => {
  const treks = [
    trek({ id: "easy", distanceKm: 1, difficulty: "Easy" }),
    trek({ id: "unknown", distanceKm: 1 }), // no difficulty (discovery-like)
  ];

  it("shows unknowns when no difficulty filter is set", () => {
    expect(applyFilters(treks, origin, filters()).map((t) => t.id)).toEqual(["easy", "unknown"]);
  });

  it("excludes unknowns when a difficulty filter is active", () => {
    const out = applyFilters(treks, origin, filters({ difficulties: ["Easy"] }));
    expect(out.map((t) => t.id)).toEqual(["easy"]);
  });

  it("matches a discovery trek by its terrain-estimated difficulty", () => {
    const disc = [
      trek({
        id: "est-mod",
        distanceKm: 1,
        tier: "discovery",
        elevationM: 1000,
        estimatedDifficulty: "Moderate",
      }),
      trek({
        id: "est-easy",
        distanceKm: 1,
        tier: "discovery",
        elevationM: 1000,
        estimatedDifficulty: "Easy",
      }),
    ];
    const out = applyFilters(disc, origin, filters({ difficulties: ["Moderate"] }));
    expect(out.map((t) => t.id)).toEqual(["est-mod"]);
  });
});

describe("applyFilters — elevation range (inclusive bounds)", () => {
  const treks = [
    trek({ id: "low", distanceKm: 1, elevationM: 800 }),
    trek({ id: "mid", distanceKm: 1, elevationM: 1200 }),
    trek({ id: "high", distanceKm: 1, elevationM: 1600 }),
    trek({ id: "noele", distanceKm: 1 }),
  ];

  it("keeps treks within [min,max] inclusive and excludes unknowns when active", () => {
    const out = applyFilters(treks, origin, filters({ elevation: [1200, 1600] }));
    expect(out.map((t) => t.id)).toEqual(["mid", "high"]);
  });

  it("an open top keeps every peak above the minimum, however high", () => {
    const himalaya = [...treks, trek({ id: "nanda-devi", distanceKm: 1, elevationM: 7791 })];
    const out = applyFilters(himalaya, origin, filters({ elevation: [1200, Infinity] }));
    expect(out.map((t) => t.id)).toEqual(["mid", "high", "nanda-devi"]);
  });
});

describe("highestInRange", () => {
  const treks = [
    trek({ id: "near", distanceKm: 10, elevationM: 1712 }),
    trek({ id: "far", distanceKm: 200, elevationM: 2678 }),
    trek({ id: "noele", distanceKm: 1 }),
  ];

  it("is the highest known elevation within the radius", () => {
    expect(highestInRange(treks, origin, 100)).toBe(1712);
    expect(highestInRange(treks, origin, 250)).toBe(2678);
  });

  it("is undefined when nothing in range has an elevation", () => {
    expect(highestInRange(treks, origin, 5)).toBeUndefined();
  });
});

describe("applyFilters — types (intersection, unknown excluded when active)", () => {
  const treks = [
    trek({ id: "hill", distanceKm: 1, type: ["Hill"] }),
    trek({ id: "fort", distanceKm: 1, type: ["Fort", "Hill"] }),
    trek({ id: "cave", distanceKm: 1, type: ["Cave"] }),
    trek({ id: "untyped", distanceKm: 1 }),
  ];

  it("matches treks sharing any selected type", () => {
    const out = applyFilters(treks, origin, filters({ types: ["Hill"] }));
    expect(out.map((t) => t.id)).toEqual(["hill", "fort"]);
  });
});

describe("applyFilters — night, permit, duration, trail length", () => {
  it("nightOnly keeps only night treks", () => {
    const treks = [
      trek({ id: "night", distanceKm: 1, nightTrek: true }),
      trek({ id: "day", distanceKm: 1, nightTrek: false }),
    ];
    expect(applyFilters(treks, origin, filters({ nightOnly: true })).map((t) => t.id)).toEqual([
      "night",
    ]);
  });

  it("permitRequired matches exactly when set", () => {
    const treks = [
      trek({ id: "permit", distanceKm: 1, permitRequired: true }),
      trek({ id: "free", distanceKm: 1, permitRequired: false }),
    ];
    expect(
      applyFilters(treks, origin, filters({ permitRequired: false })).map((t) => t.id),
    ).toEqual(["free"]);
  });

  it("durationMaxHrs uses the upper bound of the duration range", () => {
    const treks = [
      trek({ id: "short", distanceKm: 1, durationHrs: "2–3" }),
      trek({ id: "long", distanceKm: 1, durationHrs: "5–6" }),
    ];
    expect(applyFilters(treks, origin, filters({ durationMaxHrs: 4 })).map((t) => t.id)).toEqual([
      "short",
    ]);
  });

  it("trailLengthMaxKm keeps treks at or under the cap", () => {
    const treks = [
      trek({ id: "tiny", distanceKm: 1, trailLengthKm: 3 }),
      trek({ id: "big", distanceKm: 1, trailLengthKm: 12 }),
    ];
    expect(applyFilters(treks, origin, filters({ trailLengthMaxKm: 5 })).map((t) => t.id)).toEqual([
      "tiny",
    ]);
  });
});

describe("applyFilters — free-text query", () => {
  const treks = [
    trek({ id: "a", distanceKm: 1, name: "Skandagiri", nearestTown: "Chikkaballapur" }),
    trek({ id: "b", distanceKm: 1, name: "Nandi Hills", nearestTown: "Nandi" }),
  ];

  it("matches the name case-insensitively and trims whitespace", () => {
    expect(applyFilters(treks, origin, filters({ query: "  skanda " })).map((t) => t.id)).toEqual([
      "a",
    ]);
  });

  it("matches the nearest town", () => {
    expect(applyFilters(treks, origin, filters({ query: "chikka" })).map((t) => t.id)).toEqual([
      "a",
    ]);
  });
});

describe("applyFilters — terrain filters (spec 15)", () => {
  const treks = [
    trek({ id: "gem", distanceKm: 1, tier: "discovery", discoveryScore: 0.9, reliefM: 400 }),
    trek({ id: "meh", distanceKm: 1, tier: "discovery", discoveryScore: 0.3, reliefM: 120 }),
    trek({ id: "curated-noscore", distanceKm: 1 }),
  ];

  it("hiddenGemsOnly keeps only high-score peaks", () => {
    expect(applyFilters(treks, origin, filters({ hiddenGemsOnly: true })).map((t) => t.id)).toEqual(
      ["gem"],
    );
  });

  it("minReliefM keeps peaks at/above the relief and excludes unknown-relief", () => {
    expect(applyFilters(treks, origin, filters({ minReliefM: 300 })).map((t) => t.id)).toEqual([
      "gem",
    ]);
  });

  it("imposes no constraint at defaults", () => {
    expect(applyFilters(treks, origin, filters()).map((t) => t.id)).toEqual([
      "gem",
      "meh",
      "curated-noscore",
    ]);
  });

  it("namedOnly hides Unnamed terrain-detected pins (spec 31)", () => {
    const withUnnamed = [
      ...treks,
      trek({ id: "d12-x", name: "Unnamed peak (~912 m)", distanceKm: 1, tier: "discovery" }),
    ];
    expect(applyFilters(withUnnamed, origin, filters()).map((t) => t.id)).toContain("d12-x");
    expect(
      applyFilters(withUnnamed, origin, filters({ namedOnly: true })).map((t) => t.id),
    ).toEqual(["gem", "meh", "curated-noscore"]);
  });
});

describe("hiddenGemIds (spec 15)", () => {
  // Forty named peaks, all tied at the top score, 1,000 m to 1,039 m high.
  const tied = Array.from({ length: 40 }, (_, i) =>
    trek({
      id: `p${String(i).padStart(2, "0")}`,
      name: `Peak ${i}`,
      distanceKm: 1,
      tier: "discovery",
      discoveryScore: 0.94,
      elevationM: 1000 + i,
      reliefM: 200 + ((i * 7) % 40),
    }),
  );
  const ids = (treks: Trek[], radiusKm = 100) => [...hiddenGemIds(treks, origin, radiusKm)];

  it("caps the share, so a tie at the top score is not all gems", () => {
    expect(ids(tied)).toHaveLength(4); // a tenth of 40
  });

  it("breaks ties by relief, and does not depend on the input order", () => {
    const top = tied
      .filter((t) => t.elevationM! < 1038) // the two tallest are landmarks
      .sort((a, b) => b.reliefM! - a.reliefM!)
      .slice(0, 4)
      .map((t) => t.id);
    expect(ids(tied)).toEqual(top);
    expect(ids([...tied].reverse())).toEqual(top);
  });

  it("settles a full tie by id, whatever the input order", () => {
    const same = tied.map((t) => ({ ...t, reliefM: 300 }));
    expect(ids(same)).toEqual(["p00", "p01", "p02", "p03"]);
    expect(ids([...same].reverse())).toEqual(["p00", "p01", "p02", "p03"]);
  });

  it("leaves out the tallest summits around: they are the landmarks", () => {
    const central = trek({
      id: "kangchenjunga-central",
      name: "Kangchenjunga Central",
      distanceKm: 1,
      tier: "discovery",
      discoveryScore: 0.94,
      elevationM: 7811,
      reliefM: 674,
    });
    const out = ids([...tied, central]);
    expect(out).not.toContain("kangchenjunga-central");
    expect(out.length).toBeGreaterThan(0);
  });

  it("leaves out peaks that are already documented", () => {
    const rest = { distanceKm: 1, discoveryScore: 0.94, elevationM: 900, reliefM: 700 };
    const known = [
      trek({ ...rest, id: "curated" }),
      trek({ ...rest, id: "heritage", tier: "discovery", heritage: "Monument" }),
      trek({
        ...rest,
        id: "wikidata",
        tier: "discovery",
        sources: ["https://www.wikidata.org/wiki/Q485550"],
      }),
    ];
    const out = ids([...tied, ...known]);
    for (const k of known) expect(out, k.id).not.toContain(k.id);
  });

  it("never picks an unnamed pin or a low score, even to fill the share", () => {
    const treks = [
      trek({ id: "d12-x", name: "Unnamed peak (~900 m)", distanceKm: 1, discoveryScore: 0.94 }),
      trek({ id: "flat", tier: "discovery", distanceKm: 1, discoveryScore: 0.69 }),
    ].map((t) => ({ ...t, tier: "discovery" as const }));
    expect(ids(treks)).toEqual([]);
  });

  it("ranks within the radius only", () => {
    const better = trek({
      id: "far",
      distanceKm: 300,
      tier: "discovery",
      discoveryScore: 0.99,
      elevationM: 900,
    });
    expect(ids([...tied, better])).not.toContain("far");
    expect(ids([...tied, better], 400)).toContain("far");
  });

  it("other filters narrow the gems and never promote new ones", () => {
    const gems = ids(tied);
    const out = applyFilters(
      tied,
      origin,
      filters({ hiddenGemsOnly: true, elevation: [1020, Infinity] }),
    ).map((t) => t.id);
    expect(out.length).toBeGreaterThan(0);
    expect(out.length).toBeLessThan(gems.length);
    for (const id of out) expect(gems).toContain(id);
  });
});

describe("countByDifficulty", () => {
  it("tallies each difficulty and ignores unknowns", () => {
    const treks = [
      trek({ id: "1", difficulty: "Easy" }),
      trek({ id: "2", difficulty: "Easy" }),
      trek({ id: "3", difficulty: "Hard" }),
      trek({ id: "4" }),
    ];
    expect(countByDifficulty(treks)).toEqual({ Easy: 2, Moderate: 0, Hard: 1 });
  });
});

describe("query matches alternate names (spec 25)", () => {
  it("finds a peak by a name it also goes by", () => {
    const trek: Trek = {
      id: "gn-1--bengaluru",
      name: "West Hill",
      lat: 12.98,
      lng: 77.6,
      cityId: "bangalore",
      tier: "discovery",
      altNames: ["Conollys Hill"],
      sources: [],
      verified: false,
    };
    const origin: Origin = { id: "bangalore", name: "Bengaluru", lat: 12.97, lng: 77.59 };
    const out = applyFilters([trek], origin, { ...DEFAULT_FILTERS, query: "conolly" });
    expect(out).toHaveLength(1);
    expect(applyFilters([trek], origin, { ...DEFAULT_FILTERS, query: "nomatch" })).toHaveLength(0);
  });
});

describe("applyFilters — your peaks (spec 44 R16)", () => {
  const treks = [trek({ id: "a", distanceKm: 5 }), trek({ id: "b", distanceKm: 5 })];

  it("keeps only the peaks you have ticked", () => {
    const out = applyFilters(treks, origin, filters({ climbedOnly: true }), new Set(["b"]));
    expect(out.map((t) => t.id)).toEqual(["b"]);
  });

  it("keeps nothing when you have ticked nothing, rather than ignoring the filter", () => {
    expect(applyFilters(treks, origin, filters({ climbedOnly: true }))).toEqual([]);
  });

  it("is off by default", () => {
    expect(DEFAULT_FILTERS.climbedOnly).toBe(false);
  });
});

describe("difficulty filter and high summits (spec 46)", () => {
  const treks = [
    trek({ id: "low", distanceKm: 5, elevationM: 900, estimatedDifficulty: "Easy" }),
    trek({ id: "high", distanceKm: 5, elevationM: 6081, estimatedDifficulty: "Easy" }),
    trek({ id: "far", distanceKm: 900, elevationM: 6081, estimatedDifficulty: "Easy" }),
    trek({ id: "none", distanceKm: 5, elevationM: 900 }),
  ];

  it("never returns a high summit for a grade, and shows it with no grade filter", () => {
    for (const d of ["Easy", "Moderate", "Hard"] as const) {
      const ids = applyFilters(treks, origin, filters({ difficulties: [d] })).map((t) => t.id);
      expect(ids).not.toContain("high");
    }
    expect(applyFilters(treks, origin, filters()).map((t) => t.id)).toContain("high");
  });

  it("counts what it left out for having no grade, within the other filters", () => {
    expect(ungradedHidden(treks, origin, filters({ difficulties: ["Easy"] }))).toBe(1);
    expect(ungradedHidden(treks, origin, filters())).toBe(0);
  });

  it("counts a summit of unknown height too: it is left out for the same reason", () => {
    const unknown = [undefined, NaN, null as unknown as number].map((elevationM, i) =>
      trek({ id: `u${i}`, distanceKm: 5, elevationM, estimatedDifficulty: "Easy" }),
    );
    const byHand = trek({ id: "hand", distanceKm: 5, difficulty: "Hard" });
    const f = filters({ difficulties: ["Easy"] });
    expect(ungradedHidden([...unknown, byHand], origin, f)).toBe(3);
  });

  it("counts within an open elevation top and the hidden gems as well", () => {
    const f = filters({ difficulties: ["Easy"], elevation: [500, Infinity], radiusKm: 100 });
    expect(ungradedHidden(treks, origin, f)).toBe(1);
    // Three ungraded summits, of which one is a gem: the tallest is a landmark
    // and the other scores too low.
    const at = (id: string, elevationM: number, discoveryScore: number) =>
      trek({
        id,
        tier: "discovery",
        name: id,
        distanceKm: 5,
        elevationM,
        discoveryScore,
        estimatedDifficulty: "Easy",
      });
    const area = [
      at("tallest", 7000, 0.94),
      at("gem", 5000, 0.94),
      at("plain", 5000, 0.2),
      ...Array.from({ length: 17 }, (_, i) => at(`low${i}`, 900, 0.75)),
    ];
    expect(ungradedHidden(area, origin, f)).toBe(3);
    expect(ungradedHidden(area, origin, { ...f, hiddenGemsOnly: true })).toBe(1);
  });
});
