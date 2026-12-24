import { describe, it, expect } from "vitest";
import {
  gradedDifficulty,
  gradeLabel,
  gradeOf,
  NOT_GRADED,
  seasonOf,
  seasonWithheld,
  windWithheld,
} from "./altitude";
import { bestSeasonFrom, isDerivedSeason } from "./climate";

const HIMALAYA = 31;

describe("gradeOf (spec 46 R1)", () => {
  it("drops the terrain estimate from 3,500 m up, not below", () => {
    expect(gradeLabel({ elevationM: 3499, estimatedDifficulty: "Easy" })).toBe("est. Easy");
    expect(gradeLabel({ elevationM: 3500, estimatedDifficulty: "Easy" })).toBe(NOT_GRADED);
    expect(gradedDifficulty({ elevationM: 6081, estimatedDifficulty: "Easy" })).toBeUndefined();
  });

  it("keeps a grade a person gave, at any height", () => {
    expect(gradeOf({ elevationM: 5000, difficulty: "Hard", estimatedDifficulty: "Easy" })).toEqual({
      kind: "curated",
      difficulty: "Hard",
    });
  });

  it("gives no computed grade when the height is not known, and keeps a person's", () => {
    // JSON can hold null, and the app does not validate what it fetches.
    for (const elevationM of [undefined, NaN, null as unknown as number]) {
      expect(gradeOf({ elevationM, estimatedDifficulty: "Easy" })).toEqual({ kind: "unknown" });
      expect(gradeLabel({ elevationM, difficulty: "Hard" })).toBe("Hard");
    }
  });

  it("tells no data apart from too high", () => {
    expect(gradeLabel({ elevationM: 900 })).toBe("Unverified");
    expect(gradeLabel({})).toBe("Unverified");
  });
});

describe("windWithheld (spec 06)", () => {
  it("withholds the grid's wind from the cut-off up, and where the height is unknown", () => {
    expect(windWithheld(2499)).toBe(false);
    expect(windWithheld(2500)).toBe(true);
    expect(windWithheld(7816)).toBe(true);
    for (const unknown of [undefined, NaN, null as unknown as undefined]) {
      expect(windWithheld(unknown)).toBe(true);
    }
  });
});

describe("seasonOf (spec 46 R2)", () => {
  const derived = { tier: "discovery", bestSeason: "Oct–Jan (driest)" } as const;

  it("withholds a rainfall season from the snow line up in the north", () => {
    expect(seasonOf({ ...derived, lat: HIMALAYA, elevationM: 2479 })).toBe("Oct–Jan (driest)");
    expect(seasonOf({ ...derived, lat: HIMALAYA, elevationM: 2480 })).toBeUndefined();
  });

  it("keeps it on the southern hills, which the snow study does not cover", () => {
    expect(seasonOf({ ...derived, lat: 10.17, elevationM: 2678 })).toBe("Oct–Jan (driest)");
  });

  it("keeps a person's season but not one derived for a curated trek", () => {
    const at = { tier: "curated", lat: HIMALAYA, elevationM: 4000 } as const;
    expect(seasonOf({ ...at, bestSeason: "May–Jun" })).toBe("May–Jun");
    expect(seasonOf({ ...at, bestSeason: "Oct–Jan (driest)" })).toBeUndefined();
  });

  it("withholds it in the north when the height is not known", () => {
    for (const elevationM of [undefined, NaN, null as unknown as number]) {
      expect(seasonOf({ ...derived, lat: HIMALAYA, elevationM })).toBeUndefined();
      expect(seasonOf({ ...derived, lat: 13, elevationM })).toBe("Oct–Jan (driest)");
      const byHand = { tier: "curated", lat: HIMALAYA, elevationM, bestSeason: "May–Jun" } as const;
      expect(seasonOf(byHand)).toBe("May–Jun");
    }
  });

  it("withholds even where no season was baked, so the reason can be shown", () => {
    expect(seasonWithheld({ tier: "discovery", lat: HIMALAYA, elevationM: 4000 })).toBe(true);
  });
});

describe("isDerivedSeason", () => {
  it("recognises every shape bestSeasonFrom writes, and no other", () => {
    const wet = [5, 5, 5, 50, 90, 200, 300, 300, 200, 100, 40, 10];
    const dry = wet.map((_, i) => (i === 7 ? 30 : 1));
    for (const m of [wet, dry]) {
      const s = bestSeasonFrom(m);
      if (s) expect(isDerivedSeason(s), s).toBe(true);
    }
    expect(bestSeasonFrom(wet)).toBeDefined();
    expect(isDerivedSeason("Oct–Feb")).toBe(false);
  });
});
