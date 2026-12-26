import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  cellKeyFor,
  cellKeysAround,
  loadCellsReport,
  loadTreksAround,
  resetCellCache,
} from "./cells";

beforeEach(resetCellCache);

describe("cell maths", () => {
  it("keys coordinates into 1° cells (floor semantics)", () => {
    expect(cellKeyFor(12.97, 77.59)).toBe("12_77");
    expect(cellKeyFor(12.0, 77.0)).toBe("12_77");
    expect(cellKeyFor(-1.2, 36.8)).toBe("-2_36");
  });

  it("covers the radius conservatively", () => {
    const keys = cellKeysAround(12.97, 77.59, 100);
    expect(keys).toContain("12_77");
    expect(keys).toContain("13_78"); // 100 km reaches the neighbours
    expect(keys.length).toBeGreaterThanOrEqual(6); // 2 lat rows × 3 lng cols here
    // 25 km from a cell centre stays within a 2×2 block at most.
    expect(cellKeysAround(12.5, 77.5, 25).length).toBeLessThanOrEqual(4);
  });
});

describe("loadTreksAround", () => {
  const trek = (id: string, lat: number, lng: number) => ({
    id,
    name: id,
    lat,
    lng,
    tier: "discovery",
    sources: [],
    verified: false,
  });

  it("fetches the index once, then only listed intersecting cells, with caching", async () => {
    const getJson = vi.fn(async (path: string) => {
      if (path.endsWith("index.json")) return { cells: { "12_77": 2, "20_85": 1 } };
      if (path.endsWith("12_77.json")) return [trek("a", 12.9, 77.5), trek("b", 12.1, 77.9)];
      throw new Error(`unexpected fetch ${path}`);
    });
    const first = await loadTreksAround(12.97, 77.59, 100, getJson);
    expect(first.map((t) => t.id)).toEqual(["a", "b"]);
    // Second call, same area: everything served from cache.
    await loadTreksAround(12.5, 77.5, 50, getJson);
    const fetched = getJson.mock.calls.map((c) => String(c[0]));
    expect(fetched.filter((p) => p.endsWith("index.json"))).toHaveLength(1);
    expect(fetched.filter((p) => p.endsWith("12_77.json"))).toHaveLength(1);
    // The far-away listed cell was never requested.
    expect(fetched.some((p) => p.endsWith("20_85.json"))).toBe(false);
  });

  it("skips failed cells without failing the whole load, and retries next time", async () => {
    let fail = true;
    const getJson = vi.fn(async (path: string) => {
      if (path.endsWith("index.json")) return { cells: { "12_77": 1, "12_78": 1 } };
      if (path.endsWith("12_78.json")) {
        if (fail) throw new Error("net");
        return [trek("late", 12.5, 78.1)];
      }
      return [trek("ok", 12.5, 77.5)];
    });
    const first = await loadTreksAround(12.5, 77.9, 60, getJson);
    expect(first.map((t) => t.id)).toEqual(["ok"]);
    fail = false;
    const second = await loadTreksAround(12.5, 77.9, 60, getJson);
    expect(second.map((t) => t.id).sort()).toEqual(["late", "ok"]);
  });
});

describe("loads that overlap (spec 30)", () => {
  it("share a request that is still under way, and one failure is each one's gap", async () => {
    const release: (() => void)[] = [];
    const getJson = vi.fn(async (path: string) => {
      if (path.endsWith("/index.json")) return { cells: { "12_77": 1, "13_77": 1 } };
      await new Promise<void>((r) => release.push(r));
      if (path.endsWith("/13_77.json")) throw new Error("HTTP 503");
      return [];
    });
    const both = Promise.all([
      loadCellsReport(12.97, 77.59, 100, getJson),
      loadCellsReport(12.97, 77.59, 105, getJson),
    ]);
    await vi.waitFor(() => expect(release.length).toBeGreaterThanOrEqual(2));
    release.forEach((r) => r());
    expect((await both).map((r) => r.missing)).toEqual([1, 1]);
    expect(getJson).toHaveBeenCalledTimes(3); // index, 12_77, 13_77
    // The failure is not remembered: the next load asks for that cell again.
    const again = loadCellsReport(12.97, 77.59, 100, getJson);
    await vi.waitFor(() => expect(getJson).toHaveBeenCalledTimes(4));
    release.forEach((r) => r());
    await again;
  });
});

describe("a request that stalls (spec 30)", () => {
  it("is given up after a minute, counted as missing, and asked for again", async () => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
    const fetched = vi.fn((path: string, init?: RequestInit) =>
      path.endsWith("/index.json")
        ? Promise.resolve(Response.json({ cells: { "12_77": 1 } }))
        : new Promise<Response>((_, reject) =>
            init?.signal?.addEventListener("abort", () => reject(new Error("timed out"))),
          ),
    );
    vi.stubGlobal("fetch", fetched);
    const load = loadCellsReport(12.97, 77.59, 50);
    await vi.waitFor(() => expect(fetched).toHaveBeenCalledTimes(2));
    limit.abort();
    expect((await load).missing).toBe(1);
    expect(timeout).toHaveBeenCalledWith(60_000);
    fetched.mockResolvedValue(Response.json([]));
    expect((await loadCellsReport(12.97, 77.59, 50)).missing).toBe(0);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
});

describe("loadCellsReport — an empty list is not proof of an empty radius (spec 44 R11)", () => {
  it("counts the cells it could not fetch, alongside the treks it could", async () => {
    resetCellCache();
    const getJson = async (path: string) => {
      if (path.endsWith("/index.json")) return { cells: { "12_77": 1, "13_77": 1 } };
      if (path.endsWith("/13_77.json")) throw new Error("HTTP 503");
      return [
        {
          id: "a",
          name: "A",
          lat: 12.5,
          lng: 77.5,
          tier: "discovery",
          sources: [],
          verified: false,
        },
      ];
    };
    const r = await loadCellsReport(12.97, 77.59, 100, getJson);
    expect(r.treks.map((t) => t.id)).toEqual(["a"]);
    expect(r.wanted).toBe(2);
    expect(r.missing).toBe(1);
  });

  it("reports nothing missing when every cell arrived", async () => {
    resetCellCache();
    const getJson = async (path: string) =>
      path.endsWith("/index.json") ? { cells: { "12_77": 1 } } : [];
    expect((await loadCellsReport(12.97, 77.59, 50, getJson)).missing).toBe(0);
  });
});
