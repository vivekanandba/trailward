import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  precomputeRegion,
  recomputeRegions,
  reportRegions,
  dedupeAgainstCurated,
  enrichCuratedTerrain,
  mergeManualPeaks,
  toListedTreks,
  toDetectedTreks,
  preserveEnrichment,
  preserveEnrichmentByLocation,
  type DiscoverFetchers,
  type RegionConfig,
} from "./discover-precompute";
import type { GeonamesSummit } from "./sources/geonames";
import { manualPeaksNear, MANUAL_PEAKS } from "./seed/manual-peaks";
import { validateTrek, type Origin, type Trek } from "../src/lib/trek";
import type { ParsedPeak } from "../src/lib/overpass";

const PUNE: Origin = { id: "geo:18.5204,73.8567", name: "Pune", lat: 18.5204, lng: 73.8567 };
const CFG: RegionConfig = { radiusKm: 150, maxCandidates: 60, enrichLimit: 40, trailLimit: 40 };

// A rugged, undocumented peak and a flat, famous one — the point is that
// scoring, not elevation, decides the final rank (every candidate is scored).
const ruggedUnknown: ParsedPeak = {
  id: "osm-1",
  name: "Rugged Unknown",
  lat: 18.51,
  lng: 73.84,
  elevationM: 1400,
  notability: { hasWikipediaTag: false, hasWikidataTag: false },
};
const flatFamous: ParsedPeak = {
  id: "osm-2",
  name: "Flat Famous",
  lat: 18.53,
  lng: 73.86,
  elevationM: 1500,
  notability: { hasWikipediaTag: true, hasWikidataTag: true },
};

// Elevations index-aligned to the candidate order (Overpass order = peaks array):
// [ruggedUnknown(center+8 ring), flatFamous(center+8 ring)].
const elevs = [
  1400,
  ...Array<number>(8).fill(1100), // rugged: relief 300, slope ~34° → topo ~1
  1500,
  ...Array<number>(8).fill(1495), // flat: relief 5 → confidence 0 → topo 0
];

const fetchers = (over: Partial<DiscoverFetchers> = {}): DiscoverFetchers => ({
  peaks: async () => [ruggedUnknown, flatFamous],
  elevations: async () => elevs,
  tourismPoints: async () => [],
  ...over,
});

describe("precomputeRegion", () => {
  it("ranks a rugged, undocumented peak above a flat, famous, taller one", async () => {
    const treks = await precomputeRegion(PUNE, fetchers(), CFG);
    expect(treks).toHaveLength(2);
    expect(treks[0].name).toBe("Rugged Unknown");
    expect(treks[0].discoveryScore!).toBeGreaterThan(treks[1].discoveryScore!);
  });

  it("emits valid discovery-tier treks scoped to the region", async () => {
    const [top] = await precomputeRegion(PUNE, fetchers(), CFG);
    expect(validateTrek(top).ok).toBe(true);
    expect(top.tier).toBe("discovery");
    expect(top.verified).toBe(false);
    expect(top.id).toBe("osm-1"); // region-free (spec 30): distance decides reach, not membership
    expect(top.sources[0]).toContain("openstreetmap.org/node/1");
  });

  it("computes and rounds the terrain fields + estimated difficulty", async () => {
    const [top] = await precomputeRegion(PUNE, fetchers(), CFG);
    expect(top.reliefM).toBe(300);
    expect(top.prominenceProxyM).toBe(300);
    expect(top.meanSlopeDeg).toBeCloseTo(33.7, 0);
    expect(top.terrainConfidence).toBe(1);
    expect(top.estimatedDifficulty).toBe("Hard"); // slope ≥ 20°
  });

  it("prefers an authoritative OSM prominence tag over the DEM proxy", async () => {
    const withProm: ParsedPeak = {
      ...ruggedUnknown,
      notability: { ...ruggedUnknown.notability, osmProminenceM: 555 },
    };
    const single = await precomputeRegion(
      PUNE,
      {
        peaks: async () => [withProm],
        elevations: async () => [1400, ...Array<number>(8).fill(1100)], // DEM proxy would be 300
        tourismPoints: async () => [],
      },
      CFG,
    );
    expect(single[0].prominenceProxyM).toBe(555);
  });

  it("enriches the kept peaks with a photo, summary, and nearest town", async () => {
    const [top] = await precomputeRegion(
      PUNE,
      fetchers({
        enrich: async () => ({
          image: { url: "https://upload.wikimedia.org/x.jpg", attribution: "Commons" },
          highlights: "A quiet ridge above the valley.",
          nearestTown: "Lonavala",
        }),
      }),
      CFG,
    );
    expect(top.image?.url).toContain("upload.wikimedia.org");
    expect(top.highlights).toBe("A quiet ridge above the valley.");
    expect(top.nearestTown).toBe("Lonavala");
    expect(validateTrek(top).ok).toBe(true);
  });

  it("attaches a trail + POIs from the trailAndPois fetcher to top peaks (spec 14/15)", async () => {
    const [top] = await precomputeRegion(
      PUNE,
      fetchers({
        trailAndPois: async () => ({
          trail: {
            coords: [
              [18.51, 73.84],
              [18.52, 73.85],
            ],
            lengthKm: 1.2,
            gainM: 80,
            profile: [700, 780],
          },
          pois: [{ kind: "parking", lat: 18.5, lng: 73.83, distM: 600 }],
        }),
      }),
      CFG,
    );
    expect(top.trail?.lengthKm).toBe(1.2);
    expect(top.trail?.gainM).toBe(80);
    expect(top.pois?.[0].kind).toBe("parking");
    expect(validateTrek(top).ok).toBe(true);
  });

  it("refuses to emit a region when elevations misalign with sample points", async () => {
    await expect(
      precomputeRegion(PUNE, fetchers({ elevations: async () => [1400, 1100] }), CFG),
    ).rejects.toThrow(/misaligned/);
  });

  it("returns [] when no peaks are found", async () => {
    const treks = await precomputeRegion(PUNE, fetchers({ peaks: async () => [] }), CFG);
    expect(treks).toEqual([]);
  });

  it("propagates a fetch failure so the caller can skip the region", async () => {
    await expect(
      precomputeRegion(
        PUNE,
        fetchers({
          peaks: async () => {
            throw new Error("overpass 504");
          },
        }),
        CFG,
      ),
    ).rejects.toThrow(/overpass/);
  });
});

describe("manual peaks (spec 12)", () => {
  const manual: ParsedPeak = {
    id: "manual-puligundu",
    name: "Puligundu",
    lat: 13.3417,
    lng: 79.2032,
    notability: { hasWikipediaTag: false, hasWikidataTag: false },
    sourceUrl: "https://www.openstreetmap.org/#map=16/13.3417/79.2032",
    note: "A granite rock hill near Chittoor.",
  };

  it("mergeManualPeaks puts manual first and drops an OSM duplicate within 200 m", () => {
    const osmDup: ParsedPeak = { ...manual, id: "osm-99", sourceUrl: undefined, note: undefined };
    const osmFar: ParsedPeak = {
      id: "osm-1",
      name: "Far",
      lat: 13.9,
      lng: 79.9,
      notability: { hasWikipediaTag: false, hasWikidataTag: false },
    };
    const merged = mergeManualPeaks([manual], [osmDup, osmFar]);
    expect(merged.map((p) => p.id)).toEqual(["manual-puligundu", "osm-1"]);
  });

  it("manualPeaksNear returns in-range entries mapped to ParsedPeak", () => {
    const near = manualPeaksNear(
      { id: "bangalore", name: "Bengaluru", lat: 12.9716, lng: 77.5946 },
      500,
    );
    expect(near.find((p) => p.id === "manual-puligundu")).toBeTruthy();
    // Out of range at 10 km.
    expect(manualPeaksNear({ id: "x", name: "x", lat: 12.9716, lng: 77.5946 }, 10)).toHaveLength(0);
  });

  it("seeds Puligundu with a known coordinate", () => {
    const p = MANUAL_PEAKS.find((m) => m.id === "manual-puligundu")!;
    expect(p.lat).toBeCloseTo(13.3417, 3);
    expect(p.lng).toBeCloseTo(79.2032, 3);
  });

  it("a manual candidate becomes a discovery Trek carrying its source + note", async () => {
    const [trek] = await precomputeRegion(
      { id: "bangalore", name: "Bengaluru", lat: 12.9716, lng: 77.5946 },
      {
        peaks: async () => [],
        manualPeaks: () => [manual],
        elevations: async () => [1000, ...Array<number>(8).fill(700)], // relief 300
        tourismPoints: async () => [],
      },
      { radiusKm: 500, maxCandidates: 20000, enrichLimit: 0, trailLimit: 0 },
    );
    expect(trek.name).toBe("Puligundu");
    expect(trek.tier).toBe("discovery");
    expect(trek.reliefM).toBe(300);
    expect(trek.highlights).toContain("granite");
    expect(trek.sources[0]).toContain("openstreetmap.org");
    expect(validateTrek(trek).ok).toBe(true);
  });

  it("always enriches a manual peak (photo/town) even below enrichLimit, keeping its note", async () => {
    const [trek] = await precomputeRegion(
      { id: "bangalore", name: "Bengaluru", lat: 12.9716, lng: 77.5946 },
      {
        peaks: async () => [],
        manualPeaks: () => [manual],
        elevations: async () => [1000, ...Array<number>(8).fill(700)],
        tourismPoints: async () => [],
        enrich: async () => ({
          image: { url: "https://upload.wikimedia.org/x.jpg", attribution: "Commons" },
          highlights: "auto summary that must NOT overwrite the manual note",
          nearestTown: "Chittoor",
        }),
      },
      { radiusKm: 500, maxCandidates: 20000, enrichLimit: 0, trailLimit: 0 }, // rank-0 enrichment, yet manual still enriched
    );
    expect(trek.image?.url).toContain("upload.wikimedia.org");
    expect(trek.nearestTown).toBe("Chittoor");
    expect(trek.highlights).toContain("granite"); // manual note preserved
  });
});

describe("GeoNames listed summits (spec 16)", () => {
  const scored: Trek = {
    id: "osm-1",
    name: "Scored Peak",
    lat: 18.51,
    lng: 73.84,
    cityId: "geo:18.5204,73.8567",
    tier: "discovery",
    discoveryScore: 0.8,
    reliefM: 300,
    estimatedDifficulty: "Hard",
    sources: ["https://www.openstreetmap.org/node/1"],
    verified: false,
  };
  const summit: GeonamesSummit = {
    id: "12345",
    name: "Listed Hill",
    lat: 18.7,
    lng: 74.0,
    elevationM: 900,
  };

  it("maps a summit to an unscored listed discovery trek (name + elevation, no topo fields)", () => {
    const [t] = toListedTreks([summit], []);
    expect(t.id).toBe("gn-12345");
    expect(t.name).toBe("Listed Hill");
    expect(t.elevationM).toBe(900);
    expect(t.tier).toBe("discovery");
    expect(t.verified).toBe(false);
    expect(t.sources[0]).toBe("https://www.geonames.org/12345");
    // Listed pins are NOT topo-scored — these must be absent so filters/UI treat
    // them as unranked (and hidden-gems/relief filters exclude them).
    expect(t.discoveryScore).toBeUndefined();
    expect(t.reliefM).toBeUndefined();
    expect(t.estimatedDifficulty).toBeUndefined();
    expect(validateTrek(t).ok).toBe(true);
  });

  it("uses an extra summit's own id and source link (spec 31)", () => {
    const [t] = toListedTreks(
      [{ ...summit, fullId: "osmx-991", sourceUrl: "https://www.openstreetmap.org/node/991" }],
      [],
    );
    expect(t.id).toBe("osmx-991");
    expect(t.sources[0]).toBe("https://www.openstreetmap.org/node/991");
    expect(validateTrek(t).ok).toBe(true);
  });

  it("an extra summit within the occupancy radius of a GeoNames pin is dropped", () => {
    const out = toListedTreks(
      [summit, { ...summit, id: "x", fullId: "wd-Q9", sourceUrl: "u", lat: summit.lat + 0.001 }],
      [],
    );
    expect(out.map((t) => t.id)).toEqual(["gn-12345"]);
  });

  it("carries DEM-scored fields (spec 17) so the pin ranks like an OSM peak", () => {
    const [t] = toListedTreks(
      [
        {
          ...summit,
          reliefM: 320,
          prominenceProxyM: 300,
          meanSlopeDeg: 18.5,
          terrainConfidence: 0.9,
          discoveryScore: 0.82,
          estimatedDifficulty: "Moderate",
        },
      ],
      [],
    );
    expect(t.reliefM).toBe(320);
    expect(t.meanSlopeDeg).toBe(18.5);
    expect(t.discoveryScore).toBe(0.82);
    expect(t.estimatedDifficulty).toBe("Moderate");
    expect(validateTrek(t).ok).toBe(true);
  });

  it("omits elevationM when GeoNames had none", () => {
    const [t] = toListedTreks([{ id: "9", name: "No Elev", lat: 18.7, lng: 74.0 }], []);
    expect(t.elevationM).toBeUndefined();
    expect(validateTrek(t).ok).toBe(true);
  });

  it("drops a summit that duplicates an already-scored peak (within 250 m)", () => {
    const dup: GeonamesSummit = { id: "77", name: "Dup", lat: 18.5101, lng: 73.8401 };
    expect(toListedTreks([dup], [scored])).toHaveLength(0);
  });

  it("dedupes listed summits against each other", () => {
    const a: GeonamesSummit = { id: "1", name: "A", lat: 18.7, lng: 74.0 };
    const b: GeonamesSummit = { id: "2", name: "B", lat: 18.7001, lng: 74.0001 }; // ~15 m away
    expect(toListedTreks([a, b], []).map((t) => t.id)).toEqual(["gn-1"]);
  });
});

describe("enrichCuratedTerrain", () => {
  const curated: Trek = {
    id: "skandagiri",
    name: "Skandagiri",
    lat: 13.5021,
    lng: 77.6911,
    cityId: "bangalore",
    tier: "curated",
    elevationM: 1350,
    difficulty: "Moderate",
    sources: ["https://en.wikipedia.org/wiki/Skandagiri"],
    verified: true,
  };

  it("attaches relief/slope/prominence without touching curated difficulty/verification", async () => {
    const [out] = await enrichCuratedTerrain(
      [curated],
      async () => [1350, ...Array<number>(8).fill(1100)], // relief 250
    );
    expect(out.reliefM).toBe(250);
    expect(out.prominenceProxyM).toBe(250);
    expect(out.difficulty).toBe("Moderate"); // unchanged
    expect(out.discoveryScore).toBeUndefined(); // curated never gets a gem score
    expect(out.verified).toBe(true);
  });

  it("leaves a trek unchanged when the DEM can't resolve relief", async () => {
    const [out] = await enrichCuratedTerrain(
      [curated],
      async () => Array<number>(9).fill(1350), // flat → relief 0
    );
    expect(out.reliefM).toBeUndefined();
  });
});

describe("dedupeAgainstCurated", () => {
  const mk = (id: string, lat: number, lng: number, tier: Trek["tier"]): Trek => ({
    id,
    name: id,
    lat,
    lng,
    cityId: "bangalore",
    tier,
    sources: tier === "curated" ? ["https://x"] : [],
    verified: tier === "curated",
  });

  it("drops a discovery peak that sits on top of a curated trek", () => {
    const curated = [mk("skandagiri", 13.5021, 77.6911, "curated")];
    const discovery = [
      mk("osm-1", 13.5022, 77.6912, "discovery"), // ~15 m away → same summit
      mk("osm-2", 13.9, 77.9, "discovery"), // far → a genuine new peak
    ];
    const out = dedupeAgainstCurated(discovery, curated);
    expect(out.map((t) => t.id)).toEqual(["osm-2"]);
  });

  it("keeps everything when there are no curated treks", () => {
    const discovery = [mk("osm-1--pune", 18.5, 73.8, "discovery")];
    expect(dedupeAgainstCurated(discovery, [])).toHaveLength(1);
  });
});

describe("preserveEnrichment (spec 25 — cron must not wipe hand-baked fields)", () => {
  const prev: Trek = {
    id: "gn-1",
    name: "X",
    lat: 13,
    lng: 77,
    cityId: "bangalore",
    tier: "discovery",
    bestSeason: "Dec–Apr (driest)",
    protectedArea: "BRT Wildlife Sanctuary",
    hillFeatures: ["fort"],
    historicalNote: { text: "old", source: "Imperial Gazetteer of India", year: 1908 },
    sources: [],
    verified: false,
  };
  const fresh: Trek = {
    id: "gn-1",
    name: "X",
    lat: 13,
    lng: 77,
    cityId: "bangalore",
    tier: "discovery",
    sources: [],
    verified: false,
  };

  it("carries hand-baked fields onto the regenerated record", () => {
    const [out] = preserveEnrichment([fresh], [prev]);
    expect(out.bestSeason).toBe("Dec–Apr (driest)");
    expect(out.protectedArea).toBe("BRT Wildlife Sanctuary");
    expect(out.hillFeatures).toEqual(["fort"]);
    expect(out.historicalNote?.year).toBe(1908);
  });

  it("carries a photo, gallery, text and nearest town a lookup missed this run", () => {
    const img = { url: "https://upload.wikimedia.org/a.jpg", attribution: "Commons" };
    const withMedia = {
      ...prev,
      image: img,
      gallery: [img],
      highlights: "A hill.",
      nearestTown: "Somwarpet",
    };
    const [out] = preserveEnrichment([fresh], [withMedia as Trek]);
    expect(out.image).toEqual(img);
    expect(out.gallery).toEqual([img]);
    expect(out.highlights).toBe("A hill.");
    expect(out.nearestTown).toBe("Somwarpet");
  });

  it("never overwrites a value the fresh record already has", () => {
    const [out] = preserveEnrichment([{ ...fresh, hillFeatures: ["temple"] }], [prev]);
    expect(out.hillFeatures).toEqual(["temple"]);
  });

  it("preserveEnrichmentByLocation carries fields across regenerated ids (spec 27)", () => {
    // Same summit, ~1 px NMS shift → new id, coordinates ~40 m away.
    const rescanned: Trek = { ...fresh, id: "d12-9-9-9-9", lat: 13.0004, lng: 77.0 };
    const [out] = preserveEnrichmentByLocation([rescanned], [prev]);
    expect(out.bestSeason).toBe("Dec–Apr (driest)");
    expect(out.hillFeatures).toEqual(["fort"]);
    expect(out.id).toBe("d12-9-9-9-9"); // only fields carry, never identity
  });

  it("preserveEnrichmentByLocation ignores records beyond the carryover radius", () => {
    const farAway: Trek = { ...fresh, id: "d12-8-8-8-8", lat: 13.005, lng: 77.0 }; // ~550 m
    const [out] = preserveEnrichmentByLocation([farAway], [prev]);
    expect(out.bestSeason).toBeUndefined();
  });

  it("leaves records with no previous counterpart untouched", () => {
    const [out] = preserveEnrichment([{ ...fresh, id: "new" }], [prev]);
    expect(out.bestSeason).toBeUndefined();
  });
});

describe("trails and trailhead POIs across refreshes (spec 14)", () => {
  const base: Trek = {
    id: "osm-4",
    name: "Kodachadri",
    lat: 13.861,
    lng: 74.875,
    tier: "discovery",
    sources: ["https://www.openstreetmap.org/node/4"],
    verified: false,
  };
  const trail: NonNullable<Trek["trail"]> = {
    coords: [
      [13.861, 74.875],
      [13.865, 74.879],
    ],
    lengthKm: 0.62,
    gainM: 120,
    profile: [1200, 1320],
    seenOn: "2026-11-09",
  };
  const pois: NonNullable<Trek["pois"]> = [
    { kind: "parking", lat: 13.86, lng: 74.87, distM: 550, seenOn: "2026-11-09" },
  ];
  const prev: Trek = { ...base, trail, pois };

  it("keeps the previous trail and POIs, with the date they were last seen", () => {
    const [out] = preserveEnrichment([base], [prev]);
    expect(out.trail).toEqual(trail);
    expect(out.pois).toEqual(pois);
  });

  it("lets a freshly fetched trail and POIs win", () => {
    const fresh = {
      trail: { ...trail, coords: [...trail.coords].reverse(), seenOn: "2026-12-21" },
      pois: [{ ...pois[0], distM: 90, seenOn: "2026-12-21" }],
    };
    const [out] = preserveEnrichment([{ ...base, ...fresh }], [prev]);
    expect(out.trail).toEqual(fresh.trail);
    expect(out.pois).toEqual(fresh.pois);
  });

  it("drops both when the same id now points at another place", () => {
    const moved = { ...base, lat: base.lat + 0.005 }; // ~550 m
    const [out] = preserveEnrichment([moved], [{ ...prev, nearestTown: "Nagara" }]);
    expect(out.trail).toBeUndefined();
    expect(out.pois).toBeUndefined();
    expect(out.nearestTown).toBe("Nagara"); // the other fields still go by id
  });

  it("keeps the climb of a path refetched unchanged while the DEM was down", () => {
    const unmeasured = { coords: trail.coords, lengthKm: 0.62, gainM: 0, seenOn: "2026-12-21" };
    const [same] = preserveEnrichment([{ ...base, trail: unmeasured }], [prev]);
    expect(same.trail).toEqual({ ...trail, seenOn: "2026-12-21" });
    // A path that changed was never climbed by the old profile.
    const redrawn = { ...unmeasured, coords: [...trail.coords].reverse() };
    const [other] = preserveEnrichment([{ ...base, trail: redrawn }], [prev]);
    expect(other.trail).toEqual(redrawn);
  });

  it("carries both across a regenerated id", () => {
    const rescanned = { ...base, id: "d12-1-2-3-4", lat: base.lat + 0.0004 };
    const [out] = preserveEnrichmentByLocation([rescanned], [prev]);
    expect(out.trail).toEqual(trail);
    expect(out.pois).toEqual(pois);
  });

  it("keeps what one region fetched when an overlapping region did not ask", async () => {
    // The same summit through two regions, the second of which gets no trail.
    const answers = [{ trail, pois }];
    const live = fetchers({ trailAndPois: async () => answers.shift() ?? {} });
    const { records } = await recomputeRegions([PUNE, { ...PUNE, name: "Nashik" }], [], live);
    expect(records.filter((t) => t.trail && t.pois)).toHaveLength(1);
  });

  it("reports how many lookups found a path, answered without one, or failed", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const answers = [{ trail }, { failed: true }];
    await precomputeRegion(
      PUNE,
      fetchers({ trailAndPois: async () => answers.shift() ?? {} }),
      CFG,
    );
    const lines = log.mock.calls.map((c) => String(c[0]));
    log.mockRestore();
    expect(lines).toContain(
      "[discover] Pune: trail lookups: 1 found, 0 answered with none, 1 failed.",
    );
  });
});

describe("terrain-detected summits (spec 27)", () => {
  const det = {
    id: "d12-2931-1892-10-20",
    name: "Unnamed peak (~912 m)",
    lat: 18.7,
    lng: 74.0,
    elevationM: 912,
    reliefM: 210,
    prominenceProxyM: 190,
    meanSlopeDeg: 14.2,
    terrainConfidence: 0.9,
    discoveryScore: 0.81,
    estimatedDifficulty: "Moderate" as const,
  };

  it("maps a detected summit to a flagged, scored discovery trek", () => {
    const [t] = toDetectedTreks([det], []);
    expect(t.id).toBe("d12-2931-1892-10-20");
    expect(t.detected).toBe(true);
    expect(t.discoveryScore).toBe(0.81);
    expect(t.estimatedDifficulty).toBe("Moderate");
    expect(t.sources[0]).toContain("opentopomap.org");
    expect(validateTrek(t).ok).toBe(true);
  });

  it("drops a detected summit near ANY existing pin — named sources win", () => {
    const named: Trek = {
      id: "gn-9",
      name: "Named Hill",
      lat: 18.7002,
      lng: 74.0003,
      cityId: "c",
      tier: "discovery",
      sources: [],
      verified: false,
    };
    expect(toDetectedTreks([det], [named])).toHaveLength(0);
  });
});

describe("human-supplied names survive regeneration (spec 29)", () => {
  const det = {
    id: "d12-9-9-9-9",
    name: "Unnamed peak (~500 m)",
    lat: 18.8,
    lng: 74.1,
    elevationM: 500,
    reliefM: 180,
    prominenceProxyM: 150,
    meanSlopeDeg: 12,
    terrainConfidence: 0.9,
    discoveryScore: 0.7,
    estimatedDifficulty: "Moderate" as const,
  };

  it("applies the community name + issue provenance over the summit file's name", () => {
    const [t] = toDetectedTreks([det], [], {
      "d12-9-9-9-9": { name: "Bilikal Betta", issue: 57 },
    });
    expect(t.name).toBe("Bilikal Betta");
    expect(t.highlights).toBe("Named by the community via issue #57.");
    expect(validateTrek(t).ok).toBe(true);
  });

  it("leaves other summits untouched", () => {
    const [t] = toDetectedTreks([det], [], {});
    expect(t.name).toBe("Unnamed peak (~500 m)");
  });
});

// The 2026-12-21 refresh skipped all five regions and ended green, so nobody was
// told; 2026-12-07 skipped four (spec 10).
describe("recomputeRegions (spec 10, spec 11)", () => {
  const MUMBAI: Origin = { id: "geo:19.076,72.8777", name: "Mumbai", lat: 19.076, lng: 72.8777 };
  const HYDERABAD: Origin = {
    id: "geo:17.385,78.4867",
    name: "Hyderabad",
    lat: 17.385,
    lng: 78.4867,
  };
  let prior: Trek;

  beforeEach(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const [trek] = await precomputeRegion(PUNE, fetchers(), CFG);
    prior = { ...trek, id: "osm-900", name: "Prior Hill", lat: 17.4, lng: 78.5 };
  });
  afterEach(() => vi.restoreAllMocks());

  /** Pune answers; every other region gets `other`. */
  const only = (other: () => Promise<ParsedPeak[]>) =>
    fetchers({
      peaks: async (o) => (o.name === "Pune" ? [ruggedUnknown, flatFamous] : other()),
    });

  it("keeps the good region's peaks and the failed region's prior ones, and names the failure", async () => {
    const out = await recomputeRegions(
      [PUNE, HYDERABAD],
      [prior],
      only(async () => {
        throw new Error("HTTP 502");
      }),
    );
    expect(out.succeeded.map((o) => o.name)).toEqual(["Pune"]);
    expect(out.failed).toEqual([{ name: "Hyderabad", reason: "HTTP 502" }]);
    expect(out.records.map((t) => t.id).sort()).toEqual(["osm-1", "osm-2", "osm-900"]);
  });

  it("counts a region that came back empty as failed, not as emptied", async () => {
    const out = await recomputeRegions(
      [PUNE, HYDERABAD],
      [prior],
      only(async () => []),
    );
    expect(out.failed.map((f) => f.name)).toEqual(["Hyderabad"]);
    expect(out.records).toContainEqual(prior);
  });

  it("drops a prior record a recomputed region no longer finds", async () => {
    const gone = { ...prior, lat: PUNE.lat, lng: PUNE.lng };
    const out = await recomputeRegions([PUNE], [gone], fetchers());
    expect(out.failed).toEqual([]);
    expect(out.records.map((t) => t.id)).not.toContain("osm-900");
  });

  it("loses nothing when every region fails", async () => {
    const down = fetchers({
      peaks: async () => {
        throw new Error("down");
      },
    });
    const out = await recomputeRegions([PUNE, MUMBAI], [prior], down);
    expect(out.succeeded).toEqual([]);
    expect(out.failed).toHaveLength(2);
    expect(out.records).toEqual([prior]);
  });
});

describe("reportRegions (spec 10)", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "regions-"));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it("says incomplete when even one region failed, annotating which and why", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = join(dir, "out");
    reportRegions([{ name: "Pune", reason: "HTTP 502\nbusy" }], 5, out);
    expect(readFileSync(out, "utf8")).toBe("regions=incomplete\n");
    expect(error.mock.calls).toEqual([
      ["::error::[discover] 1 of 5 regions failed: Pune (HTTP 502 busy)"],
    ]);
  });

  it("says complete, and nothing else, when every region was recomputed", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = join(dir, "out");
    reportRegions([], 5, out);
    expect(readFileSync(out, "utf8")).toBe("regions=complete\n");
    expect(error).not.toHaveBeenCalled();
  });
});
