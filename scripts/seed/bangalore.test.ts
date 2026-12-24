import { describe, it, expect } from "vitest";
import { BANGALORE_SEED, CURATED_PROVENANCE, CURATED_SAME_AS } from "./bangalore";
import { validateDataset } from "../../src/lib/trek";
import { distanceFrom } from "../../src/lib/distance";

// Spec 48: a curated coordinate is somebody's survey, not a remembered number.
describe("curated seed provenance (spec 48)", () => {
  it("is a valid dataset on its own", () => {
    expect(validateDataset(BANGALORE_SEED).ok).toBe(true);
  });

  it("covers every seed and nothing else", () => {
    expect(Object.keys(CURATED_PROVENANCE).sort()).toEqual(BANGALORE_SEED.map((t) => t.id).sort());
  });

  it.each(BANGALORE_SEED.map((t) => [t.id, t] as const))(
    "%s cites a dated map object for its point",
    (id, seed) => {
      const p = CURATED_PROVENANCE[id];
      expect(p.point).toMatch(/^https:\/\/www\.openstreetmap\.org\/(node|way)\/\d+$/);
      expect(p.accessed).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(seed.sources).toContain(p.point);
      if (seed.trailhead) {
        expect(seed.trailhead.source).toMatch(/^https:\/\/www\.openstreetmap\.org\//);
        // A start line kilometres from the hill is a wrong object, not a trailhead.
        expect(distanceFrom(seed, seed.trailhead)).toBeLessThan(2);
      }
    },
  );

  it("cites none of the three Wikipedia pages that no longer exist", () => {
    const all = BANGALORE_SEED.flatMap((t) => t.sources);
    for (const dead of ["Ramadevarabetta", "Kabbaladurga", "Avalabetta"]) {
      expect(all).not.toContain(`https://en.wikipedia.org/wiki/${dead}`);
    }
  });

  it("leaves Anthargange's summit unknown, and gives its reviewed twins", () => {
    const unknown = BANGALORE_SEED.filter((t) => t.summitUnknown).map((t) => t.id);
    expect(unknown).toEqual(["anthargange"]);
    expect(CURATED_SAME_AS.anthargange).toContain("osm-676520030");
  });
});
