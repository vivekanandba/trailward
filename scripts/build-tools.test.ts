import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import { pickVolumes } from "./build-gazetteer";
import { pickTargets, matchHeritage } from "./build-hillfeatures";
import { filterUnknown, buildIndiaMask, inIndia, isPlausibleSummit } from "./build-detect";
import { isImplausibleTrek } from "./scrub-implausible";
import {
  fieldCounts,
  driftViolations,
  curatedLosses,
  pagesLost,
  carriedLosses,
} from "./check-enrichment-drift";
import { featuresNear } from "./build-names";
import { regionFreeId, mergeDuplicates } from "./migrate-region-free";
import { cellsFor } from "./build-climate";
import { pickAltNames } from "./geonames/build-geonames";
import type { Trek } from "../src/lib/trek";
import { climateCellKey } from "../src/lib/climate";

// Pure selection helpers of the hand-run build tools. The tools' network shells
// are exercised by running them; these lock in *what they choose to fetch*,
// which is where the cost and the correctness live.

describe("pickVolumes (gazetteer)", () => {
  it("prefers southern provincial series and alphabetical spans", () => {
    const docs = [
      { identifier: "old", title: "Imperial Gazetteer Of India Vol Ii(1885)" },
      { identifier: "madras", title: "Imperial Gazetteer of India Provincial Series Madras" },
      { identifier: "span", title: "The Imperial Gazetteer Of India Vol-xx Pardi To Pusad" },
    ];
    expect(pickVolumes(docs)[0]).toBe("madras");
    expect(pickVolumes(docs).indexOf("span")).toBeLessThan(pickVolumes(docs).indexOf("old"));
  });

  it("drops entries missing an identifier or title, and honours the cap", () => {
    const docs = [
      { identifier: "a", title: "Imperial Gazetteer of India Vol 1" },
      { identifier: "b" },
      { title: "no id" },
    ];
    expect(pickVolumes(docs)).toEqual(["a"]);
    expect(
      pickVolumes(
        [...Array(30)].map((_, i) => ({ identifier: `v${i}`, title: "Vol" })),
        5,
      ),
    ).toHaveLength(5);
  });
});

const mk = (over: Partial<Trek> & Pick<Trek, "id">): Trek => ({
  name: over.id,
  lat: 13,
  lng: 77,
  cityId: "bangalore",
  tier: "discovery",
  sources: [],
  verified: false,
  ...over,
});

describe("pickTargets (hill features)", () => {
  it("always includes curated treks and anything with a trail or POIs", () => {
    const treks = [
      mk({ id: "cur", tier: "curated", verified: true, sources: ["https://x"] }),
      mk({ id: "withPois", pois: [{ kind: "parking", lat: 13, lng: 77, distM: 10 }] }),
      mk({ id: "plain" }),
    ];
    const ids = pickTargets(treks, 0).map((t) => t.id);
    expect(ids).toContain("cur");
    expect(ids).toContain("withPois");
    expect(ids).not.toContain("plain");
  });

  it("adds the top-scoring discovery peak per 1° cell, without duplicating", () => {
    const treks = [
      mk({ id: "hi", discoveryScore: 0.9 }),
      mk({ id: "lo", discoveryScore: 0.1 }), // same cell as "hi" → loses
      mk({ id: "other", lat: 18.5, lng: 73.9, discoveryScore: 0.5 }), // its own cell
    ];
    const ids = pickTargets(treks, 6).map((t) => t.id);
    expect(ids).toContain("hi");
    expect(ids).toContain("other");
    expect(ids).not.toContain("lo");
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("cellsFor (climate)", () => {
  it("returns one sample point per distinct grid cell, at the cell centre", () => {
    const treks = [
      mk({ id: "a", lat: 13.01, lng: 77.01 }),
      mk({ id: "b", lat: 13.02, lng: 77.02 }),
    ];
    const cells = cellsFor(treks);
    expect(cells).toHaveLength(1); // same 0.25° cell
    expect(cells[0].key).toBe(climateCellKey(13.01, 77.01));
    // Centre of the cell, so the sample represents the whole cell.
    expect(cells[0].lat).toBeCloseTo(13.125, 3);
    expect(cells[0].lng).toBeCloseTo(77.125, 3);
  });

  it("separates treks in different cells", () => {
    expect(
      cellsFor([mk({ id: "a", lat: 13, lng: 77 }), mk({ id: "b", lat: 14, lng: 78 })]),
    ).toHaveLength(2);
  });
});

describe("pickVolumes tolerates archive.org's multi-valued title field", () => {
  it("accepts a title returned as an array of strings", () => {
    const docs = [
      { identifier: "arr", title: ["Imperial Gazetteer of India", "Provincial Series Madras"] },
      { identifier: "str", title: "Imperial Gazetteer Of India Vol Ii(1885)" },
    ];
    // The array-titled Madras volume must both survive and outrank the 1885 one.
    expect(pickVolumes(docs)).toEqual(["arr", "str"]);
  });

  it("ignores a title of an unexpected type instead of throwing", () => {
    expect(() => pickVolumes([{ identifier: "x", title: 42 }])).not.toThrow();
    expect(pickVolumes([{ identifier: "x", title: 42 }])).toEqual([]);
  });
});

describe("matchHeritage (spec 24)", () => {
  const t = mk({ id: "x", lat: 13.3702, lng: 77.5758 });
  it("matches the nearest designation within 600 m and rejects farther ones", () => {
    expect(
      matchHeritage(t, [{ lat: 13.3705, lng: 77.576, status: "Monument of National Importance" }]),
    ).toBe("Monument of National Importance");
    expect(matchHeritage(t, [{ lat: 13.4, lng: 77.6, status: "Too Far" }])).toBeUndefined();
  });
});

describe("pickAltNames (spec 25)", () => {
  it("keeps distinct Latin variants, dropping the primary and near-duplicates", () => {
    expect(pickAltNames("West Hill", "Conollys Hill,West Hill,Wèst Hîll,ವೆಸ್ಟ್ ಹಿಲ್")).toEqual([
      "Conollys Hill",
    ]);
  });

  it("caps the list and skips over-long or empty candidates", () => {
    const raw = ["A Peak", "B Peak", "C Peak", "D Peak", "", "x".repeat(50)].join(",");
    expect(pickAltNames("Primary", raw, 3)).toEqual(["A Peak", "B Peak", "C Peak"]);
  });

  it("returns [] for an empty column", () => {
    expect(pickAltNames("Name", "")).toEqual([]);
  });
});

describe("filterUnknown (spec 27 — named databases win)", () => {
  const peak = { lat: 13.0, lng: 77.0, elevationM: 900, reliefM: 200 };
  it("drops a candidate within 400 m of an existing pin and keeps distant ones", () => {
    expect(filterUnknown([peak], [{ lat: 13.002, lng: 77.001 }])).toHaveLength(0);
    expect(filterUnknown([peak], [{ lat: 13.05, lng: 77.05 }])).toHaveLength(1);
    expect(filterUnknown([peak], [])).toHaveLength(1);
  });
});

describe("featuresNear (build-names grid)", () => {
  it("returns features from the 3×3 neighbourhood buckets only", () => {
    const CELL = 0.012;
    const grid = new Map([
      [
        `${Math.floor(13.0 / CELL)}:${Math.floor(77.0 / CELL)}`,
        [{ name: "Near RF", code: "RESF", lat: 13.0, lng: 77.0 }],
      ],
      [
        `${Math.floor(14.0 / CELL)}:${Math.floor(78.0 / CELL)}`,
        [{ name: "Far RF", code: "RESF", lat: 14.0, lng: 78.0 }],
      ],
    ]);
    const near = featuresNear(grid, 13.0, 77.0).map((f) => f.name);
    expect(near).toContain("Near RF");
    expect(near).not.toContain("Far RF");
  });
});

describe("region-free migration helpers (spec 30)", () => {
  it("regionFreeId strips per-region suffixes, leaves curated slugs alone", () => {
    expect(regionFreeId("gn-11252043--bengaluru")).toBe("gn-11252043");
    expect(regionFreeId("d12-2947-1901-246-99--bengaluru")).toBe("d12-2947-1901-246-99");
    expect(regionFreeId("osm-123--pune")).toBe("osm-123");
    expect(regionFreeId("skandagiri")).toBe("skandagiri");
  });

  it("mergeDuplicates unions enrichment and prefers a real name over a placeholder", () => {
    const a = mk({ id: "d12-1--x", name: "Unnamed peak (~500 m)", bestSeason: "Dec–Apr (driest)" });
    const b = mk({
      id: "d12-1--y",
      name: "Bilikal Betta",
      landCover: "Forest",
      highlights: "via issue #3",
    });
    const merged = mergeDuplicates([a, b]);
    expect(merged.name).toBe("Bilikal Betta");
    expect(merged.bestSeason).toBe("Dec–Apr (driest)");
    expect(merged.landCover).toBe("Forest");
    expect(merged.cityId).toBeUndefined(); // discovery pins are nationwide now
  });
});

describe("enrichment drift guard (spec 31)", () => {
  const trek = (over: Record<string, unknown>) =>
    ({ id: "t", name: "T", lat: 12, lng: 77, ...over }) as never;

  it("counts records, non-Unnamed names, and enrichment fields", () => {
    const counts = fieldCounts([
      trek({ name: "Skandagiri", bestSeason: "Oct–Feb", landCover: "Forest" }),
      trek({ name: "Unnamed peak (~900 m)", bestSeason: "Oct–Feb" }),
    ]);
    expect(counts).toMatchObject({ records: 2, name: 1, bestSeason: 2, landCover: 1 });
  });

  it("flags drops beyond tolerance, allows small wobble and growth", () => {
    const baseline = { records: 1000, bestSeason: 1000, landCover: 500 };
    expect(driftViolations(baseline, { records: 1000, bestSeason: 995, landCover: 600 })).toEqual(
      [],
    );
    const bad = driftViolations(baseline, { records: 1000, bestSeason: 400, landCover: 500 });
    expect(bad).toHaveLength(1);
    expect(bad[0]).toContain("bestSeason: 1000 → 400");
  });

  it("names, per record and field, each curated route fact or photo that was lost", () => {
    const img = { url: "https://upload.wikimedia.org/a.jpg", attribution: "Commons" };
    const c = (id: string, over: Record<string, unknown> = {}) =>
      trek({
        id,
        name: id,
        tier: "curated",
        distanceKm: 60,
        driveTimeMin: 90,
        image: img,
        ...over,
      });
    const head = [
      c("a", { distanceKm: undefined, driveTimeMin: undefined }), // routed this run
      c("b"), // loses its drive time: the totals match, the guard must not
      c("half", { driveTimeMin: undefined }), // already short one; now loses the other
      c("never", { distanceKm: undefined }), // never had one: not a loss
      c("photo"),
      c("resourced"), // a reviewed PR changed its cited sources: the fold drops it on purpose
      c("moved"), // corrected by more than 120 m: likewise
      trek({ id: "pin", name: "pin", tier: "discovery", image: img }), // promoted this run
      c("gone"),
      c("demoted"), // seed removed; discovery found the summit again
    ];
    const now = [
      c("a"),
      c("b", { driveTimeMin: undefined }),
      c("half", { distanceKm: undefined, driveTimeMin: undefined }),
      c("never", { distanceKm: undefined }),
      c("photo", { image: undefined }),
      c("resourced", { image: undefined, sources: ["https://en.wikipedia.org/wiki/Other"] }),
      // ...but its route facts are still checked.
      c("moved", { image: undefined, lat: 12.01, driveTimeMin: undefined }),
      c("pin", { distanceKm: undefined, driveTimeMin: undefined, image: undefined }),
      c("new", { distanceKm: undefined }),
      trek({ id: "demoted", name: "demoted", tier: "discovery" }),
    ];
    expect(curatedLosses(head, now)).toEqual([
      "b: lost driveTimeMin",
      "half: lost distanceKm",
      "photo: lost image",
      "moved: lost driveTimeMin",
    ]);
  });

  it("does not count discovery photos, whose per-run churn is not an outage", () => {
    const img = { url: "https://upload.wikimedia.org/a.jpg", attribution: "Commons" };
    const d = (over: Record<string, unknown> = {}) =>
      trek({ id: "d", name: "D", tier: "discovery", image: img, ...over });
    expect(curatedLosses([d()], [d({ image: undefined })])).toEqual([]);
  });

  it("refuses a refresh that takes down a published page whose record is still here", () => {
    // Kumara Parvatha's page rested on its photo; the 2026-11-07 refresh lost
    // the photo and with it the page.
    const img = { url: "https://upload.wikimedia.org/a.jpg", attribution: "Commons" };
    const peak = trek({
      id: "osm-1",
      name: "Kumara Parvatha",
      tier: "discovery",
      image: img,
      lat: 12.66,
      lng: 75.69,
      discoveryScore: 0.9,
    });
    // Three bigger peaks share its 1° cell, so only the photo earned it a page.
    const others = [1, 2, 3].map((n) =>
      trek({
        id: `osm-${n + 1}`,
        name: `Bigger ${n}`,
        tier: "discovery",
        lat: 12.7,
        lng: 75.7,
        discoveryScore: 0.95,
        elevationM: 1800 + n,
      }),
    );
    expect(
      pagesLost([peak, ...others], [{ ...(peak as Trek), image: undefined }, ...others]),
    ).toEqual(["osm-1 (Kumara Parvatha)"]);
    // A record gone from the dataset takes its page with it: not this check's.
    expect(pagesLost([peak, ...others], others)).toEqual([]);
    // Rank churn is not a loss: a page held only by its place in the cell's
    // top three may change hands when a neighbour's score moves.
    const ranked = (id: string, score: number) =>
      trek({ id, name: id, tier: "discovery", lat: 13.5, lng: 76.5, discoveryScore: score });
    const before = [ranked("a", 0.9), ranked("b", 0.8), ranked("c", 0.7), ranked("d", 0.6)];
    const after = [ranked("a", 0.9), ranked("b", 0.8), ranked("c", 0.5), ranked("d", 0.6)];
    expect(pagesLost(before, after)).toEqual([]);
  });

  it("runs the per-record carried check only for the weekly refresh", () => {
    // The hand-run rebakes clear some carried fields on purpose (spec 32).
    const pkg = JSON.parse(readFileSync(resolve(__dirname, "../package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["check:refresh"]).toMatch(/check-enrichment-drift\.ts --refresh/);
  });

  it("names every record that kept its id but lost a carried photo or text", () => {
    // Sesha Parvata lost its photo, kept a page by rank, and pushed
    // Dipadakallu out: only the cause is visible on both.
    const img = { url: "https://upload.wikimedia.org/a.jpg", attribution: "Commons" };
    const sesha = trek({
      id: "osm-6",
      name: "Sesha Parvata",
      tier: "discovery",
      image: img,
      highlights: "A hill.",
    });
    expect(carriedLosses([sesha], [{ ...(sesha as Trek), image: undefined }])).toEqual([
      "osm-6 (Sesha Parvata): lost image",
    ]);
    expect(carriedLosses([sesha], [sesha])).toEqual([]);
    // Every carried field, a history note included: it earns a page as well.
    const note = { text: "A fort in 1908.", source: "Imperial Gazetteer of India", year: 1908 };
    const full = { ...(sesha as Trek), historicalNote: note, nearestTown: "Somwarpet" };
    expect(
      carriedLosses([full], [{ ...full, historicalNote: undefined, nearestTown: undefined }]),
    ).toEqual(["osm-6 (Sesha Parvata): lost historicalNote, nearestTown"]);
    // A record promoted to curated is curatedLosses' to judge.
    expect(
      carriedLosses([sesha], [{ ...(sesha as Trek), tier: "curated", image: undefined }]),
    ).toEqual([]);
    expect(carriedLosses([sesha], [])).toEqual([]); // a record gone is not this check's
    const cur = trek({ id: "c", name: "C", tier: "curated", image: img });
    expect(carriedLosses([cur], [{ ...(cur as Trek), image: undefined }])).toEqual([]); // curatedLosses' job
  });

  it("counts trails and POIs, and names each record that lost one (spec 14)", () => {
    const trail = { coords: [[12, 77]], lengthKm: 1, gainM: 1 };
    const pois = [{ kind: "water", lat: 12, lng: 77, distM: 5 }];
    const had = (over: Record<string, unknown> = {}) =>
      trek({ id: "osm-9", name: "Kudremukha", tier: "discovery", trail, pois, ...over });
    const none = { trail: undefined, pois: undefined };
    expect(fieldCounts([had(), had(none)])).toMatchObject({ records: 2, trail: 1, pois: 1 });
    expect(carriedLosses([had()], [had(none)])).toEqual(["osm-9 (Kudremukha): lost trail, pois"]);
    // Moved more than 120 m: the carry drops both on purpose.
    expect(carriedLosses([had()], [had({ ...none, lat: 12.005 })])).toEqual([]);
    const cur = (over: Record<string, unknown> = {}) => had({ tier: "curated", ...over });
    expect(curatedLosses([cur()], [cur(none)])).toEqual(["osm-9: lost trail and pois"]);
    expect(curatedLosses([cur()], [cur({ ...none, lat: 12.005 })])).toEqual([]);
  });

  it("tolerates single-record wobble on tiny hand-curated fields", () => {
    // heritage 2 → 1 is a 50% relative drop but only one record — not a failure.
    expect(driftViolations({ heritage: 2 }, { heritage: 1 })).toEqual([]);
    // A wipe of a mid-size field still trips even though it's "only" 30 records.
    expect(driftViolations({ hillFeatures: 30 }, { hillFeatures: 0 })).toHaveLength(1);
  });
});

describe("plausibility gate (spec 33 — corrupt DEM rosettes must not ship)", () => {
  it("rejects the real Pune-coast corrupt record and accepts real summits", () => {
    // The actual record that shipped: "Unnamed peak (~6,426 m)" in open water.
    expect(isPlausibleSummit({ meanSlopeDeg: 85.5, reliefM: 5748, elevationM: 6426 })).toBe(false);
    // Savandurga, ground truth from spec 27.
    expect(isPlausibleSummit({ meanSlopeDeg: 18.5, reliefM: 374, elevationM: 1217 })).toBe(true);
    // Each rule individually: slope, absolute relief, relief-vs-elevation.
    expect(isPlausibleSummit({ meanSlopeDeg: 61, reliefM: 300, elevationM: 900 })).toBe(false);
    expect(isPlausibleSummit({ meanSlopeDeg: 30, reliefM: 2600, elevationM: 7000 })).toBe(false);
    expect(isPlausibleSummit({ meanSlopeDeg: 30, reliefM: 900, elevationM: 100 })).toBe(false);
    // Himalayan giant: steep but physically coherent.
    expect(isPlausibleSummit({ meanSlopeDeg: 45, reliefM: 2400, elevationM: 8000 })).toBe(true);
  });

  it("isImplausibleTrek scrubs Water-cover detected pins but never named-source pins", () => {
    const base = { id: "d12-1", name: "X", lat: 12, lng: 77, tier: "discovery" } as never;
    expect(
      isImplausibleTrek({ ...(base as object), detected: true, landCover: "Water" } as never),
    ).toBe(true);
    expect(
      isImplausibleTrek({
        ...(base as object),
        detected: true,
        meanSlopeDeg: 20,
        reliefM: 200,
        elevationM: 800,
        landCover: "Forest",
      } as never),
    ).toBe(false);
    // A gn- listed pin in water (island summit!) is untouched.
    expect(isImplausibleTrek({ ...(base as object), landCover: "Water" } as never)).toBe(false);
  });
});

describe("India mask (spec 30 — detection must not surface neighbours' peaks)", () => {
  it("keeps summits near Indian features and drops those far from any", () => {
    const mask = buildIndiaMask([
      { lat: 12.97, lng: 77.59 },
      { lat: 32.2, lng: 77.18 },
    ]);
    expect(inIndia({ lat: 12.99, lng: 77.61 }, mask)).toBe(true); // beside Bengaluru
    expect(inIndia({ lat: 32.21, lng: 77.19 }, mask)).toBe(true); // Himachal
    expect(inIndia({ lat: 28.0, lng: 84.0 }, mask)).toBe(false); // central Nepal
    expect(inIndia({ lat: 36.0, lng: 68.35 }, mask)).toBe(false); // Hindu Kush
  });
});
