import { describe, it, expect } from "vitest";
import { difficultyMark, markPath, type Mark } from "./markers";
import type { Difficulty } from "./trek";

const MARKS: Mark[] = ["circle", "square", "triangle", "dot"];

/** The shape alone: the path at a fixed place and size, no colour. */
const outline = (m: Mark) => markPath(m, 0, 0, 10);

/** Extents of a path's absolute points (polygons only). */
function points(d: string): [number, number][] {
  return [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
}

describe("difficulty marks: a second encoding beside colour (issue #111, spec 08)", () => {
  it("gives every difficulty, and no difficulty, its own shape", () => {
    const all: (Difficulty | undefined)[] = ["Easy", "Moderate", "Hard", undefined];
    const shapes = all.map((d) => outline(difficultyMark(d)));
    expect(new Set(shapes).size).toBe(all.length);
  });

  it("draws an ungraded peak as a neutral mark, never as one of the graded ones", () => {
    expect(difficultyMark(undefined)).toBe("dot");
    for (const d of ["Easy", "Moderate", "Hard"] as const) {
      expect(difficultyMark(d)).not.toBe("dot");
    }
  });

  it("centres each shape on its place and scales it with the radius", () => {
    for (const mark of ["square", "triangle"] as const) {
      const at = points(markPath(mark, 100, 50, 8));
      const xs = at.map(([x]) => x);
      expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(100, 1);
      const ys = at.map(([, y]) => y);
      expect(Math.min(...ys)).toBeLessThan(50);
      expect(Math.max(...ys)).toBeGreaterThan(50);
      const small = points(markPath(mark, 0, 0, 4));
      const big = points(markPath(mark, 0, 0, 8));
      expect(big[0][1] / small[0][1]).toBeCloseTo(2, 1);
    }
  });

  it("reaches at most a pixel past the invisible 16 px tap ring at the largest pin size", () => {
    for (const mark of ["square", "triangle"] as const) {
      for (const [x, y] of points(markPath(mark, 0, 0, 11))) {
        expect(Math.hypot(x, y)).toBeLessThanOrEqual(17);
      }
    }
  });

  it("writes valid path data for every mark", () => {
    for (const m of MARKS) expect(markPath(m, 12.345678, 9.87654, 5)).toMatch(/^M[-\d. LMalz]+$/);
  });
});
