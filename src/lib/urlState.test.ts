import { describe, it, expect } from "vitest";
import { encodeState, decodeState } from "./urlState";
import { DEFAULT_FILTERS, type FilterState } from "./filters";
import type { Origin } from "./trek";

const origin: Origin = { id: "bangalore", name: "Bengaluru", lat: 12.9716, lng: 77.5946 };

function roundTrip(origin: Origin, filters: FilterState, selectedId?: string) {
  return decodeState(new URLSearchParams(encodeState(origin, filters, selectedId)));
}

describe("urlState", () => {
  it("round-trips the origin (incl. id, which selects curated vs discovery)", () => {
    const s = roundTrip(origin, DEFAULT_FILTERS);
    expect(s.origin).toEqual(origin);
  });

  it("omits default filters from the query string", () => {
    const qs = encodeState(origin, DEFAULT_FILTERS);
    expect(qs).not.toMatch(/(^|&)(r|d|t|e|tl|du|p|n|q|sel)=/);
  });

  it("round-trips active filters and selection", () => {
    const filters: FilterState = {
      ...DEFAULT_FILTERS,
      radiusKm: 60,
      difficulties: ["Easy", "Hard"],
      types: ["Fort"],
      elevation: [500, 1500],
      permitRequired: false,
      nightOnly: true,
      hiddenGemsOnly: true,
      namedOnly: true,
      climbedOnly: true,
      minReliefM: 150,
      query: "hill",
    };
    const s = roundTrip(origin, filters, "skandagiri");
    expect(s.filters).toEqual(filters);
    expect(s.selectedId).toBe("skandagiri");
  });

  it("round-trips a minimum elevation with no upper limit", () => {
    const filters: FilterState = { ...DEFAULT_FILTERS, elevation: [500, Infinity] };
    expect(encodeState(origin, filters)).toMatch(/(^|&)e=500-(&|$)/);
    expect(roundTrip(origin, filters).filters.elevation).toEqual([500, Infinity]);
  });

  it("an old link keeps the exact range it was shared with", () => {
    const s = decodeState(new URLSearchParams("e=500-2000"));
    expect(s.filters.elevation).toEqual([500, 2000]);
  });

  it("drops an elevation range that excludes nothing or cannot be read", () => {
    for (const e of ["0-", "-", "500", "x-", "500-x"]) {
      const s = decodeState(new URLSearchParams({ e }));
      expect(s.filters.elevation, e).toBeUndefined();
    }
  });

  it("rejects garbage terrain-filter params (spec 33)", () => {
    const s = decodeState(new URLSearchParams("hg=yes&nm=0&mr=-5"));
    expect(s.filters.hiddenGemsOnly).toBe(false);
    expect(s.filters.namedOnly).toBe(false);
    expect(s.filters.minReliefM).toBeUndefined();
  });

  it("falls back to defaults for missing/invalid params", () => {
    const s = decodeState(new URLSearchParams("r=abc&e=bad&oid=x"));
    expect(s.filters.radiusKm).toBe(DEFAULT_FILTERS.radiusKm);
    expect(s.filters.elevation).toBeUndefined();
    expect(s.origin).toBeUndefined(); // incomplete origin (no lat/lng/name) → dropped
    expect(s.selectedId).toBeUndefined();
  });

  it("holds a radius from a link to what the slider allows", () => {
    // Every cell in the radius is listed before any loads: r=1e9 froze the tab.
    const radius = (r: string) => decodeState(new URLSearchParams({ r })).filters.radiusKm;
    expect(radius("1e9")).toBe(500);
    expect(radius("501")).toBe(500);
    expect(radius("500")).toBe(500);
    expect(radius("10")).toBe(10);
    expect(radius("0.001")).toBe(10);
    for (const bad of ["0", "-5", "Infinity"]) expect(radius(bad)).toBe(DEFAULT_FILTERS.radiusKm);
  });

  it("ignores unknown difficulty/type tokens", () => {
    const s = decodeState(new URLSearchParams("d=Easy,Bogus&t=Fort,Nope"));
    expect(s.filters.difficulties).toEqual(["Easy"]);
    expect(s.filters.types).toEqual(["Fort"]);
  });
});
