import { describe, it, expect } from "vitest";
import {
  DEFAULT_FILTERS,
  applyFilters,
  countByDifficulty,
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
});
