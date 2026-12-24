import { describe, it, expect } from "vitest";
import { runBuildLandCover, landCoverPathsFor, MAX_LOSS_FRACTION } from "./build-landcover";
import { memoryIO } from "./lib/buildIO";
import type { Trek } from "../src/lib/trek";

const trek = (over: Partial<Trek> & Pick<Trek, "id" | "lat" | "lng">): Trek => ({
  name: over.id,
  tier: "discovery",
  sources: [],
  verified: false,
  ...over,
});

// WorldCover class codes: 10 = Tree cover ("Forest"), 80 = permanent water.
const FOREST = 10;
const WATER = 80;

const ROOT = "/repo";
const P = landCoverPathsFor(ROOT);
const seeded = (treks: Trek[]) => memoryIO({ [P.treks]: JSON.stringify(treks) });
const read = (io: ReturnType<typeof seeded>) => JSON.parse(io.files.get(P.treks)!) as Trek[];

describe("build-landcover run (spec 41)", () => {
  it("bakes the dominant class onto every sampled record", async () => {
    const io = seeded([trek({ id: "a", lat: 13, lng: 77 }), trek({ id: "b", lat: 14, lng: 78 })]);
    const out = await runBuildLandCover(io, ROOT, { classesAt: async (p) => p.map(() => FOREST) });
    expect(out.baked).toBe(2);
    expect(read(io).every((t) => t.landCover === "Forest")).toBe(true);
    expect(out.counts.get("Forest")).toBe(2);
  });

  it("drops a DETECTED pin standing in open water — a corrupt DEM sample", async () => {
    // Enough records that a single drop stays inside the tolerance; the
    // tolerance itself is exercised by its own test below.
    const many = Array.from({ length: 40 }, (_, i) => trek({ id: `r${i}`, lat: 13, lng: 77 }));
    const io = seeded([
      ...many,
      trek({ id: "ghost", lat: 20, lng: 78, detected: { prominenceM: 50 } } as never),
    ]);
    const out = await runBuildLandCover(io, ROOT, {
      classesAt: async (pts) => pts.map(() => (pts[0].lat > 15 ? WATER : FOREST)),
    });
    expect(out.dropped).toBe(1);
    expect(read(io).map((t) => t.id)).not.toContain("ghost");
    expect(read(io).length).toBe(40);
  });

  it("KEEPS a curated trek in water — only detected pins are corrupt by definition", async () => {
    const io = seeded([
      trek({
        id: "jetty",
        lat: 13,
        lng: 77,
        tier: "curated",
        sources: ["https://example.org/x"],
        verified: true,
      }),
    ]);
    const out = await runBuildLandCover(io, ROOT, { classesAt: async (p) => p.map(() => WATER) });
    expect(out.dropped).toBe(0);
    expect(read(io)[0].landCover).toBe("Water");
  });

  it("drops a STALE value when the sample returns nothing, never keeps a wrong one", async () => {
    // One record loses its reading among many that keep theirs — within
    // tolerance, so the write proceeds and the stale value is gone.
    const recs = Array.from({ length: 100 }, (_, i) =>
      trek({ id: `t${i}`, lat: 13 + i * 0.01, lng: 77, landCover: "Forest" }),
    );
    const io = seeded(recs);
    await runBuildLandCover(io, ROOT, {
      classesAt: async (pts) => pts.map(() => (pts[0].lat < 13.005 ? undefined : FOREST)),
    });
    expect(read(io)[0].landCover).toBeUndefined();
    expect(read(io)[1].landCover).toBe("Forest");
  });

  it("REFUSES the ACTUAL WorldCover incident: cover stripped, records kept", async () => {
    // This is the failure that happened. A transient header error cached null
    // for a whole 3° COG, so every sample read `undefined`. No record is
    // removed — each keeps its place and silently loses `landCover`. A guard
    // that counted removed records sat at zero throughout and wrote it out as
    // a success. ~113k records lost their cover that way.
    const many = Array.from({ length: 100 }, (_, i) =>
      trek({ id: `t${i}`, lat: 13 + i * 0.01, lng: 77, landCover: "Forest" }),
    );
    const io = seeded(many);
    const before = io.files.get(P.treks);
    await expect(
      runBuildLandCover(io, ROOT, { classesAt: async (p) => p.map(() => undefined) }),
    ).rejects.toThrow(/refusing to write/);
    expect(io.files.get(P.treks)).toBe(before);
  });

  it("REFUSES a run that would REMOVE more than the tolerance", async () => {
    // Most records bake normally, so `baked > 0` and the zero-result refusal
    // cannot fire — this must be the removal bound or nothing. The earlier
    // version of this test dropped every record, so deleting the removal bound
    // entirely left the suite green: the zero-result refusal threw instead and
    // the loose /refusing to write/ matcher could not tell them apart.
    const recs = [
      ...Array.from({ length: 20 }, (_, i) =>
        trek({ id: `d${i}`, lat: 20 + i * 0.01, lng: 77, detected: { prominenceM: 50 } } as never),
      ),
      ...Array.from({ length: 80 }, (_, i) => trek({ id: `k${i}`, lat: 13, lng: 77 })),
    ];
    const io = seeded(recs);
    const before = io.files.get(P.treks);
    await expect(
      runBuildLandCover(io, ROOT, {
        classesAt: async (pts) => pts.map(() => (pts[0].lat > 15 ? WATER : FOREST)),
      }),
    ).rejects.toThrow(/would remove 20\/100/);
    expect(io.files.get(P.treks)).toBe(before);
  });

  it("measures loss against records that HAD cover, not against the dataset", async () => {
    // The distinction is the whole guard. 40 of 1000 records carry cover and
    // all 40 lose it: that is 100% of what could be lost and must refuse, even
    // though it is only 4% of the dataset. Measuring against treks.length —
    // or letting one unrelated dropped record switch the denominator to it —
    // turned this exact case into a silent write.
    const recs = Array.from({ length: 1000 }, (_, i) =>
      trek({
        id: `t${i}`,
        lat: 13 + i * 0.001,
        lng: 77,
        ...(i < 40 ? { landCover: "Forest" } : {}),
      }),
    );
    const io = seeded(recs);
    const before = io.files.get(P.treks);
    await expect(
      runBuildLandCover(io, ROOT, {
        classesAt: async (pts) => pts.map(() => (pts[0].lat < 13.04 ? undefined : FOREST)),
      }),
    ).rejects.toThrow(/refusing to write/);
    expect(io.files.get(P.treks)).toBe(before);
  });

  it("an unrelated DROPPED record cannot loosen the cover-loss bound", async () => {
    // Same 40/40 loss, plus one detected pin in water. Sharing a denominator
    // made the second failure mode excuse the first.
    const recs = [
      ...Array.from({ length: 1000 }, (_, i) =>
        trek({
          id: `t${i}`,
          lat: 13 + i * 0.001,
          lng: 77,
          ...(i < 40 ? { landCover: "Forest" } : {}),
        }),
      ),
      trek({ id: "ghost", lat: 20, lng: 78, detected: { prominenceM: 50 } } as never),
    ];
    const io = seeded(recs);
    const before = io.files.get(P.treks);
    await expect(
      runBuildLandCover(io, ROOT, {
        classesAt: async (pts) =>
          pts.map(() => (pts[0].lat > 15 ? WATER : pts[0].lat < 13.04 ? undefined : FOREST)),
      }),
    ).rejects.toThrow(/refusing to write/);
    expect(io.files.get(P.treks)).toBe(before);
  });

  it("REFUSES when not one record resolves a class — the source is down", async () => {
    const recs = Array.from({ length: 50 }, (_, i) => trek({ id: `t${i}`, lat: 13, lng: 77 }));
    const io = seeded(recs);
    const before = io.files.get(P.treks);
    await expect(
      runBuildLandCover(io, ROOT, { classesAt: async (p) => p.map(() => undefined) }),
    ).rejects.toThrow(/not one record resolved/);
    expect(io.files.get(P.treks)).toBe(before);
  });

  it("pins the tolerance itself — 4% passes, 6% refuses", async () => {
    // Without this the constant could be raised to 0.5 (permitting the silent
    // deletion of 60,000 records) with every test still green.
    const build = (losing: number) =>
      Array.from({ length: 100 }, (_, i) =>
        trek({ id: `t${i}`, lat: 13 + i * 0.01, lng: 77, landCover: "Forest" }),
      ).map((t, i) => ({ ...t, __lose: i < losing }) as Trek & { __lose: boolean });

    const run = async (losing: number) => {
      const recs = build(losing);
      const io = seeded(recs);
      return runBuildLandCover(io, ROOT, {
        classesAt: async (pts) => {
          const idx = Math.round((pts[0].lat - 13) * 100);
          return pts.map(() => (recs[idx]?.__lose ? undefined : FOREST));
        },
      });
    };
    await expect(run(4)).resolves.toMatchObject({ lost: 4 });
    // Exactly at the tolerance is ALLOWED — "> 5%", not ">= 5%". Straddling
    // the boundary leaves the boundary itself unstated.
    await expect(run(5)).resolves.toMatchObject({ lost: 5 });
    await expect(run(6)).rejects.toThrow(/refusing to write/);
    expect(MAX_LOSS_FRACTION).toBe(0.05);
  });

  it("does nothing, and refuses nothing, for an empty dataset", async () => {
    const io = seeded([]);
    await expect(
      runBuildLandCover(io, ROOT, { classesAt: async (p) => p.map(() => FOREST) }),
    ).resolves.toMatchObject({ baked: 0, dropped: 0, lost: 0 });
  });

  it("a FIRST bake loses nothing — partial coverage is progress, not failure", async () => {
    // Nothing has cover yet, and most points resolve: that is a successful
    // first bake even though some records come back unresolved.
    const many = Array.from({ length: 100 }, (_, i) =>
      trek({ id: `t${i}`, lat: 13 + i * 0.01, lng: 77 }),
    );
    const io = seeded(many);
    await expect(
      runBuildLandCover(io, ROOT, {
        classesAt: async (pts) => pts.map(() => (pts[0].lat < 13.5 ? FOREST : undefined)),
      }),
    ).resolves.toMatchObject({ lost: 0 });
  });

  it("permits a drop within tolerance", async () => {
    const many = Array.from({ length: 100 }, (_, i) =>
      trek({
        id: `d${i}`,
        lat: 13 + i * 0.01,
        lng: 77,
        ...(i === 0 ? { detected: { prominenceM: 50 } } : {}),
      } as never),
    );
    const io = seeded(many);
    const out = await runBuildLandCover(io, ROOT, {
      classesAt: async (pts) => pts.map(() => (pts[0].lat < 13.005 ? WATER : FOREST)),
    });
    expect(out.dropped).toBe(1);
  });

  it("preserves the dataset's ORIGINAL order despite sampling spatially", async () => {
    // Sampling walks COG-then-cell order for cache locality; the written file
    // must still be in the order it arrived, or every diff is noise.
    const ids = ["z", "a", "m"];
    const io = seeded([
      trek({ id: "z", lat: 22, lng: 88 }),
      trek({ id: "a", lat: 13, lng: 77 }),
      trek({ id: "m", lat: 18, lng: 73 }),
    ]);
    await runBuildLandCover(io, ROOT, { classesAt: async (p) => p.map(() => FOREST) });
    expect(read(io).map((t) => t.id)).toEqual(ids);
  });

  it("refuses a dataset the validator rejects rather than writing it", async () => {
    const io = seeded([{ ...trek({ id: "a", lat: 13, lng: 77 }), lat: 999 } as Trek]);
    await expect(
      runBuildLandCover(io, ROOT, { classesAt: async (p) => p.map(() => FOREST) }),
    ).rejects.toThrow(/invalid/);
  });

  it("derives its paths and refuses a root that is not absolute (CON-PROC-006)", () => {
    expect(landCoverPathsFor("/x").treks).toBe("/x/src/data/treks.json");
    for (const bad of ["relative", "", "/x/../y"]) {
      expect(() => landCoverPathsFor(bad), JSON.stringify(bad)).toThrow(/refusing/);
    }
  });
});

describe("build-landcover --curated (spec 48)", () => {
  it("samples only curated records and leaves the rest untouched", async () => {
    const mk = (id: string, tier: Trek["tier"]): Trek => ({
      id,
      name: id,
      lat: 13,
      lng: 77,
      tier,
      sources: ["https://x"],
      verified: tier === "curated",
      ...(tier === "discovery" ? { landCover: "Water" } : {}),
    });
    const io = seeded([mk("a", "curated"), mk("b", "discovery")]);
    let calls = 0;
    const classesAt = async (pts: unknown[]) => (calls++, pts.map(() => 10));
    await runBuildLandCover(io, "/repo", { classesAt }, (t) => t.tier === "curated");
    const [a, b] = read(io);
    expect(calls).toBe(1);
    expect(a.landCover).toBe("Forest");
    expect(b.landCover).toBe("Water");
  });
});
