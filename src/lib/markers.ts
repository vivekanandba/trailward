// The shape of a map marker (spec 04/08): a second encoding beside the
// difficulty colour, because the colours alone do not survive red-green colour
// blindness (issue #111). Pure path strings, so the map and its legend draw the
// same shapes and neither needs Leaflet to be tested.
import type { Difficulty } from "./trek";

export type Mark = "circle" | "square" | "triangle" | "dot";

const DIFFICULTY_MARKS: Record<Difficulty, Mark> = {
  Easy: "circle",
  Moderate: "square",
  Hard: "triangle",
};

/** The mark for a difficulty; a peak with none gets the neutral dotted disc. */
export function difficultyMark(difficulty?: Difficulty): Mark {
  return difficulty ? DIFFICULTY_MARKS[difficulty] : "dot";
}

const n = (v: number): string => String(Math.round(v * 100) / 100);

function circle(x: number, y: number, r: number): string {
  const half = `a${n(r)} ${n(r)} 0 1 0 `;
  return `M${n(x - r)} ${n(y)}${half}${n(2 * r)} 0${half}${n(-2 * r)} 0z`;
}

function polygon(corners: [number, number][]): string {
  return `M${corners.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}z`;
}

/** SVG path data for a mark centred on (x, y), as big to the eye as a disc of radius r. */
export function markPath(mark: Mark, x: number, y: number, r: number): string {
  switch (mark) {
    case "circle":
      return circle(x, y, r);
    case "square": {
      const h = 0.9 * r;
      return polygon([
        [x - h, y - h],
        [x + h, y - h],
        [x + h, y + h],
        [x - h, y + h],
      ]);
    }
    case "triangle":
      return polygon([
        [x, y - 1.35 * r],
        [x + 1.25 * r, y + 0.85 * r],
        [x - 1.25 * r, y + 0.85 * r],
      ]);
    case "dot":
      // Two short crossed strokes with round caps: a solid dot in the outline's
      // colour, 3px across on the smallest pins (1.5px outline). A real hole is
      // outlined inside and out, which left a hairline of the disc.
      return `${circle(x, y, r)}M${n(x - 0.75)} ${n(y)}l1.5 0M${n(x)} ${n(y - 0.75)}l0 1.5`;
  }
}
