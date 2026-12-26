import { describe, it, expect, vi, afterEach } from "vitest";
import { MAX_DISCOVERY, discoverPeaks, parsePeaks } from "./overpass";
import { DEFAULT_ORIGIN, isTrek } from "./trek";

const overpassFixture = {
  elements: [
    {
      type: "node",
      id: 123,
      lat: 13.5021,
      lon: 77.6911,
      tags: { name: "Skandagiri", natural: "peak", ele: "1350" },
    },
    {
      type: "node",
      id: 124,
      lat: 13.1,
      lon: 77.2,
      tags: { natural: "peak" }, // unnamed, no elevation
    },
    {
      type: "node",
      id: 126,
      lat: 13.36,
      lon: 77.68,
      tags: {
        name: "Nandi",
        "name:en": "Nandi Hills",
        natural: "peak",
        ele: "1478",
        wikipedia: "en:Nandi Hills, India",
        wikidata: "Q3336720",
        prominence: "600",
      },
    },
    {
      type: "node",
      id: 125,
      lat: "bad",
      lon: 77.0,
      tags: { name: "Broken", natural: "peak" }, // invalid coords → dropped
    },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("parsePeaks (pure, shared with pipeline)", () => {
  it("turns Overpass nodes into partial treks with coords and elevation", () => {
    const peaks = parsePeaks(overpassFixture);
    expect(peaks).toHaveLength(3);
    expect(peaks[0]).toMatchObject({
      id: "osm-123",
      name: "Skandagiri",
      lat: 13.5021,
      lng: 77.6911,
      elevationM: 1350,
    });
  });

  it("captures OSM notability + prominence tags", () => {
    const nandi = parsePeaks(overpassFixture).find((p) => p.id === "osm-126")!;
    expect(nandi.notability).toEqual({
      hasWikipediaTag: true,
      hasWikidataTag: true,
      nameEn: "Nandi Hills",
      osmProminenceM: 600,
    });
  });

  it("reports absent notability tags as false/undefined", () => {
    const skanda = parsePeaks(overpassFixture).find((p) => p.id === "osm-123")!;
    expect(skanda.notability.hasWikipediaTag).toBe(false);
    expect(skanda.notability.hasWikidataTag).toBe(false);
    expect(skanda.notability.osmProminenceM).toBeUndefined();
  });

  it("takes a Latin name from name:en or int_name, never one in another script", () => {
    const nameOf = (tags: Record<string, string>) =>
      parsePeaks({ elements: [{ id: 1, lat: 13, lon: 77, tags }] })[0].notability.nameEn;
    expect(nameOf({ name: "ಕೋಟೆ ಬೆಟ್ಟ", int_name: "Kote Betta" })).toBe("Kote Betta");
    expect(nameOf({ name: "ಬೆಟ್ಟ", "name:en": "ಬೆಟ್ಟ" })).toBeUndefined();
  });

  it("names unnamed peaks and omits unparseable elevation", () => {
    const peaks = parsePeaks(overpassFixture);
    expect(peaks[1].name).toBe("Unnamed Peak");
    expect(peaks[1].elevationM).toBeUndefined();
  });

  it("drops nodes with invalid coordinates", () => {
    expect(parsePeaks(overpassFixture).some((p) => p.id === "osm-125")).toBe(false);
  });

  it("returns [] for input without an elements array", () => {
    expect(parsePeaks({})).toEqual([]);
  });
});

describe("discoverPeaks (runtime fetch)", () => {
  it("returns valid discovery-tier treks for the active origin", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => overpassFixture }),
    );

    const treks = await discoverPeaks(DEFAULT_ORIGIN, 100);
    expect(treks.length).toBeGreaterThan(0);
    for (const t of treks) {
      expect(t.tier).toBe("discovery");
      expect(t.verified).toBe(false);
      expect(t.cityId).toBe(DEFAULT_ORIGIN.id);
      expect(isTrek(t)).toBe(true);
      // The pipeline-only notability blob must not leak into runtime treks.
      expect("notability" in t).toBe(false);
    }
  });

  it("returns [] on a failed request", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 504 }));
    expect(await discoverPeaks(DEFAULT_ORIGIN, 100)).toEqual([]);
  });

  it("caps results at MAX_DISCOVERY and warns instead of silently truncating", async () => {
    const many = {
      elements: Array.from({ length: MAX_DISCOVERY + 5 }, (_, i) => ({
        type: "node",
        id: i,
        lat: 13 + i / 1000,
        lon: 77,
        tags: { name: `Peak ${i}`, natural: "peak", ele: String(500 + i) },
      })),
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => many }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const treks = await discoverPeaks(DEFAULT_ORIGIN, 100);
    expect(treks).toHaveLength(MAX_DISCOVERY);
    expect(warn).toHaveBeenCalled();
  });
});

describe("discoverPeaks (live discovery shell)", () => {
  const origin = { id: "geo:1,2", name: "Somewhere", lat: 10.5, lng: 76.5 };
  const el = (id: number, ele?: number) => ({
    type: "node",
    id,
    lat: 10.5,
    lon: 76.5,
    tags: { natural: "peak", name: `P${id}`, ...(ele ? { ele: String(ele) } : {}) },
  });

  it("maps Overpass results to minimal discovery treks", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ elements: [el(1, 900), el(2, 1100)] }))),
    );
    const treks = await discoverPeaks(origin, 50);
    expect(treks.map((t) => t.name)).toEqual(["P2", "P1"]); // elevation-sorted
    expect(treks[0]).toMatchObject({ id: "osm-2", tier: "discovery", cityId: origin.id });
    expect("notability" in treks[0]).toBe(false);
    vi.unstubAllGlobals();
  });

  it("caps at MAX_DISCOVERY keeping the highest peaks", async () => {
    const many = Array.from({ length: MAX_DISCOVERY + 20 }, (_, i) => el(i, i));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ elements: many }))),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const treks = await discoverPeaks(origin, 50);
    expect(treks).toHaveLength(MAX_DISCOVERY);
    expect(treks[0].elevationM).toBe(MAX_DISCOVERY + 19); // truncation kept the top
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    vi.unstubAllGlobals();
  });

  it("returns [] on HTTP error or network failure (caller keeps prior state)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("busy", { status: 504 })),
    );
    expect(await discoverPeaks(origin, 50)).toEqual([]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    expect(await discoverPeaks(origin, 50)).toEqual([]);
    vi.unstubAllGlobals();
  });
});
