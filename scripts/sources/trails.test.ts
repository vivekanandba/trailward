import { describe, it, expect, vi } from "vitest";
import {
  parseTrailWays,
  pickNearestTrail,
  simplifyPath,
  pathLengthKm,
  buildTrail,
  parsePois,
  parseHillFeatures,
  parseProtectedArea,
  fetchTrailAndPois,
} from "./trails";

const geomFixture = {
  elements: [
    {
      type: "way",
      geometry: [
        { lat: 13.3418, lon: 79.2033 },
        { lat: 13.3425, lon: 79.204 },
        { lat: 13.343, lon: 79.2046 },
      ],
    },
    {
      type: "way",
      geometry: [
        { lat: 13.5, lon: 79.5 }, // far away
        { lat: 13.51, lon: 79.51 },
      ],
    },
    { type: "way", geometry: [{ lat: 1, lon: 1 }] }, // <2 points → dropped
  ],
};

describe("parseTrailWays", () => {
  it("turns geom ways into polylines and drops sub-2-point ways", () => {
    const ways = parseTrailWays(geomFixture);
    expect(ways).toHaveLength(2);
    expect(ways[0][0]).toEqual([13.3418, 79.2033]);
  });
  it("returns [] for malformed input", () => {
    expect(parseTrailWays({})).toEqual([]);
  });
});

describe("pickNearestTrail", () => {
  const summit = { lat: 13.3417, lng: 79.2032 };
  it("picks the way with a vertex closest to the summit", () => {
    const picked = pickNearestTrail(parseTrailWays(geomFixture), summit);
    expect(picked?.[0]).toEqual([13.3418, 79.2033]);
  });
  it("returns undefined when the nearest way is beyond maxM", () => {
    expect(pickNearestTrail(parseTrailWays(geomFixture), summit, 5)).toBeUndefined();
  });
});

describe("simplifyPath", () => {
  it("never exceeds maxPoints and keeps the endpoints", () => {
    const long: [number, number][] = Array.from({ length: 100 }, (_, i) => [i / 100, 0]);
    const out = simplifyPath(long, 10);
    expect(out.length).toBeLessThanOrEqual(10);
    expect(out[0]).toEqual(long[0]);
    expect(out[out.length - 1]).toEqual(long[long.length - 1]);
  });
  it("returns the input unchanged when already short", () => {
    const short: [number, number][] = [
      [0, 0],
      [1, 1],
    ];
    expect(simplifyPath(short, 30)).toBe(short);
  });
});

describe("pathLengthKm", () => {
  it("sums segment lengths (~1.57 km for a 1° lat step near the equator is too big; use small steps)", () => {
    // Two ~111 m north steps → ~0.222 km.
    const km = pathLengthKm([
      [13.0, 77.0],
      [13.001, 77.0],
      [13.002, 77.0],
    ]);
    expect(km).toBeGreaterThan(0.2);
    expect(km).toBeLessThan(0.25);
  });
});

describe("parsePois", () => {
  const summit = { lat: 13.3417, lng: 79.2032 };
  it("keeps the nearest parking/water/viewpoint, one per kind", () => {
    const pois = parsePois(
      {
        elements: [
          { lat: 13.3407, lon: 79.2032, tags: { amenity: "parking" } }, // ~110m
          { lat: 13.3, lon: 79.2, tags: { amenity: "parking" } }, // far → dropped (dup kind)
          { lat: 13.3427, lon: 79.2032, tags: { natural: "spring" } }, // water
          { lat: 13.342, lon: 79.204, tags: { tourism: "viewpoint" } },
          { lat: 13.34, lon: 79.2, tags: { shop: "kiosk" } }, // irrelevant
          { type: "way", geometry: [{ lat: 13.34, lon: 79.2 }] }, // a way → ignored
        ],
      },
      summit,
    );
    const kinds = pois.map((p) => p.kind).sort();
    expect(kinds).toEqual(["parking", "viewpoint", "water"]);
    const parking = pois.find((p) => p.kind === "parking")!;
    expect(parking.distM).toBeLessThan(200); // the near one, not the far dup
  });
  it("returns [] for malformed input", () => {
    expect(parsePois({}, summit)).toEqual([]);
  });
});

describe("buildTrail", () => {
  const coords: [number, number][] = [
    [13.0, 77.0],
    [13.001, 77.0],
    [13.002, 77.0],
  ];

  it("sums only positive elevation deltas as gain and records a profile", () => {
    const trail = buildTrail(coords, [900, 950, 930]); // +50, -20 → gain 50
    expect(trail.gainM).toBe(50);
    expect(trail.profile).toEqual([900, 950, 930]);
    expect(trail.lengthKm).toBeGreaterThan(0);
  });

  it("keeps length but drops gain/profile when an elevation is missing", () => {
    const trail = buildTrail(coords, [900, undefined, 930]);
    expect(trail.gainM).toBe(0);
    expect(trail.profile).toBeUndefined();
    expect(trail.lengthKm).toBeGreaterThan(0);
  });
});

describe("parseHillFeatures (spec 22)", () => {
  it("detects forts, temples, caves and ruins, incl. ways/relations with no lat/lon", () => {
    const json = {
      elements: [
        { type: "way", tags: { historic: "fort", name: "Old fort" } }, // area, no lat/lon
        { type: "node", lat: 13, lon: 77, tags: { amenity: "place_of_worship" } },
        { type: "node", lat: 13, lon: 77, tags: { natural: "cave_entrance" } },
        { type: "relation", tags: { historic: "archaeological_site" } },
      ],
    };
    expect(parseHillFeatures(json)).toEqual(["fort", "temple", "cave", "ruins"]);
  });

  it("dedupes and returns a stable order regardless of input order", () => {
    const a = parseHillFeatures({
      elements: [
        { tags: { amenity: "place_of_worship" } },
        { tags: { historic: "fort" } },
        { tags: { historic: "fort" } },
      ],
    });
    expect(a).toEqual(["fort", "temple"]);
  });

  it("ignores trailhead POIs — those are reported as pois with a distance", () => {
    const json = {
      elements: [
        { tags: { tourism: "viewpoint" } },
        { tags: { amenity: "parking" } },
        { tags: { natural: "spring" } },
      ],
    };
    expect(parseHillFeatures(json)).toEqual([]);
  });

  it("tolerates junk input", () => {
    expect(parseHillFeatures({})).toEqual([]);
    expect(parseHillFeatures({ elements: [{}, { tags: {} }] })).toEqual([]);
  });
});

describe("parseProtectedArea (spec 24)", () => {
  it("returns the named protected_area boundary enclosing the summit", () => {
    const json = {
      elements: [
        { type: "node", lat: 1, lon: 2, tags: { amenity: "parking" } },
        { type: "area", tags: { boundary: "protected_area", name: "BRT Wildlife Sanctuary" } },
      ],
    };
    expect(parseProtectedArea(json)).toBe("BRT Wildlife Sanctuary");
  });

  it("prefers protected_area over a generic nature reserve, skips unnamed", () => {
    const json = {
      elements: [
        { type: "area", tags: { leisure: "nature_reserve", name: "Some Reserve" } },
        { type: "area", tags: { boundary: "protected_area" } }, // unnamed → useless
        { type: "area", tags: { boundary: "protected_area", name: "Real Sanctuary" } },
      ],
    };
    expect(parseProtectedArea(json)).toBe("Real Sanctuary");
  });

  it("ignores non-area elements and returns undefined when nothing encloses", () => {
    expect(
      parseProtectedArea({ elements: [{ type: "way", tags: { name: "x" } }] }),
    ).toBeUndefined();
    expect(parseProtectedArea({})).toBeUndefined();
  });
});

describe("fetchTrailAndPois provenance (spec 14)", () => {
  const summit = { lat: 13.3417, lng: 79.2032 };
  const answer = {
    elements: [
      ...geomFixture.elements,
      { type: "node", lat: 13.3407, lon: 79.2032, tags: { amenity: "parking" } },
    ],
  };
  const elev = async (pts: unknown[]) => pts.map(() => 900);

  it("dates the trail and each POI with the day OSM returned them", async () => {
    const out = await fetchTrailAndPois(summit, elev, async () => answer, "2026-12-21");
    expect(out.trail?.seenOn).toBe("2026-12-21");
    expect(out.pois?.map((p) => p.seenOn)).toEqual(["2026-12-21"]);
    expect(out.failed).toBeUndefined();
  });

  it("tells a failed lookup from an answer with nothing in it (CON-VER-009)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failed = await fetchTrailAndPois(
      summit,
      elev,
      async () => Promise.reject(new Error("HTTP 504")),
      "2026-12-21",
    );
    expect(failed).toEqual({ failed: true });
    expect(warn.mock.calls[0][0]).toContain("HTTP 504");
    warn.mockRestore();
    const empty = await fetchTrailAndPois(
      summit,
      elev,
      async () => ({ elements: [] }),
      "2026-12-21",
    );
    expect(empty).toEqual({});
  });
});
