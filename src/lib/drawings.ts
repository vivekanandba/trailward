/**
 * Three drawings made from numbers a record already holds (spec 45): the
 * hill, the year and the day. This module is geometry and wording only, with
 * no DOM, so the app can render it as SVG and a static page can print the
 * same shapes as a string.
 *
 * Each drawing carries the sentence that says what it shows (spec 44 D4), and
 * both come from one call so the picture and the words cannot disagree. A
 * missing input drops its mark and its clause together (D1).
 */
import { MONTHS, driestMonths, type MonthlyRain } from "./climate";
import { ROAD_ORIGIN, formatMinutes, type TripDistance } from "./distance";
import type { SunTimes } from "./sun";
import { list } from "./voice";

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const round1 = (n: number): number => Math.round(n * 10) / 10;

// ── The hill ────────────────────────────────────────────────────────────────

/** The hill's box, in drawing units; the baseline is the bottom edge. */
export const HILL_BOX = { w: 320, h: 100 } as const;
/** Heights are drawn at twice their scale, and the drawing's text says so. */
export const HILL_VERTICAL_EXAGGERATION = 2;
/** Below this terrain confidence the hill is not drawn (spec 11's measure). */
export const HILL_MIN_CONFIDENCE = 0.5;

// Metres per drawing unit, finest first. A hill takes the first that holds
// it, so most hills share one scale and a low one looks low beside a high one.
// On 2026-12-05 the tallest record (1,663 m of relief) needed 40.
const HILL_SCALES_M = [10, 20, 40, 80];
const HILL_PAD = 2;
// Relief and slope are read at a point and a ring this far out: the one
// geometry every scorer in scripts/ uses (spec 11).
const TERRAIN_RING_M = 450;

export interface HillInput {
  reliefM?: number;
  meanSlopeDeg?: number;
  terrainConfidence?: number;
}

export type HillDrawing =
  | {
      kind: "drawn";
      /** A closed outline inside HILL_BOX, standing on its bottom edge. */
      path: string;
      /** True below full confidence: the outline is drawn dashed. */
      dashed: boolean;
      metresPerUnit: number;
      /** Horizontal lines every `gridStepM` of relief, at these heights. */
      gridStepM: number;
      gridYs: number[];
      text: string;
    }
  | { kind: "omitted"; text: string };

/**
 * A hill of this relief whose flanks average this slope. It is a picture of
 * two numbers, not the hill's profile, and its text says so. Returns nothing
 * when the record lacks a field, and a sentence without a drawing when the
 * numbers are there but cannot honestly be drawn.
 */
export function hillDrawing(t: HillInput): HillDrawing | undefined {
  const { reliefM, meanSlopeDeg, terrainConfidence } = t;
  if (!isNum(reliefM) || !isNum(meanSlopeDeg) || !isNum(terrainConfidence)) return undefined;
  if (reliefM < 0 || meanSlopeDeg < 0 || meanSlopeDeg >= 90) return undefined;
  if (terrainConfidence < 0 || terrainConfidence > 1) return undefined;

  if (terrainConfidence < HILL_MIN_CONFIDENCE) {
    // 0 m is also what `computeTerrain` stores when it had no reading.
    if (reliefM === 0) {
      return {
        kind: "omitted",
        text: "Not drawn: the elevation model shows no relief around this point, or had no reading here.",
      };
    }
    return {
      kind: "omitted",
      text: `Not drawn: the elevation model finds only ${reliefM} m of relief around this point, too little to draw a shape from.`,
    };
  }
  // Confident and flat at once is a contradiction, not a hill to describe.
  if (reliefM === 0) return undefined;
  if (meanSlopeDeg === 0) {
    return {
      kind: "omitted",
      text: "Not drawn: the measured mean slope here is 0°, which gives no shape to draw.",
    };
  }

  const halfWidthM = reliefM / Math.tan((meanSlopeDeg * Math.PI) / 180);
  const metresPerUnit = HILL_SCALES_M.find(
    (m) =>
      (reliefM * HILL_VERTICAL_EXAGGERATION) / m <= HILL_BOX.h - HILL_PAD &&
      (2 * halfWidthM) / m <= HILL_BOX.w - 2 * HILL_PAD,
  );
  if (metresPerUnit === undefined) {
    return {
      kind: "omitted",
      text: `Not drawn: ${reliefM} m of relief at a mean slope of ${meanSlopeDeg}° is too tall or too wide for this drawing's scales.`,
    };
  }

  const unitsPerM = HILL_VERTICAL_EXAGGERATION / metresPerUnit;
  const base = HILL_BOX.h;
  const top = base - reliefM * unitsPerM;
  const cx = HILL_BOX.w / 2;
  const hw = halfWidthM / metresPerUnit;
  const p = (x: number, y: number): string => `${round1(x)},${round1(y)}`;
  const path =
    `M${p(cx - hw, base)} ` +
    `C${p(cx - 0.45 * hw, base)} ${p(cx - 0.4 * hw, top)} ${p(cx, top)} ` +
    `C${p(cx + 0.4 * hw, top)} ${p(cx + 0.45 * hw, base)} ${p(cx + hw, base)} Z`;

  // Every 100 m would crowd a tall hill at a coarse scale; a low one that is
  // only wide keeps them, or nothing in the picture would show its scale.
  const gridStepM = metresPerUnit <= 20 || reliefM < 500 ? 100 : 500;
  const gridYs: number[] = [];
  for (let m = gridStepM; m <= reliefM; m += gridStepM) gridYs.push(round1(base - m * unitsPerM));

  const dashed = terrainConfidence < 1;
  const text = [
    `By the elevation model, the ground within ${TERRAIN_RING_M} m of this point has ${reliefM} m of relief and a mean slope of ${meanSlopeDeg}°.`,
    "The outline is made from those two numbers and is not this hill's real height, width or profile; heights are drawn at twice their scale.",
    gridYs.length > 0 ? `Lines mark every ${gridStepM} m.` : "",
    dashed ? `Dashed: ${reliefM} m is near the least relief the elevation model resolves.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  return { kind: "drawn", path, dashed, metresPerUnit, gridStepM, gridYs, text };
}

// ── The year ────────────────────────────────────────────────────────────────

/** A run of months, by index (0 = Jan), inclusive, never wrapping the year. */
export interface MonthSpan {
  from: number;
  to: number;
}

export interface YearDrawing {
  /** Jan→Dec. `opacity` is the cell's fill, one hue: 0.1 dry to 1 wettest. */
  cells: { month: string; mm: number; opacity: number }[];
  /** The month to outline, when the caller knows what month it is. */
  now?: number;
  /**
   * The drier stretch by rainfall (spec 20), bracketed above the cells. Empty
   * where there is none, and where the season is unknown.
   */
  drier: MonthSpan[];
  /** A hand-entered season, bracketed below them; empty when there is none. */
  guide: MonthSpan[];
  text: string;
}

// The longest run of months a record's `bestSeason` can name by hand:
// "Oct–Feb". A derived season reads "Dec–Apr (driest)" and does not match.
const GUIDE_SEASON = /^([A-Z][a-z]{2})–([A-Z][a-z]{2})$/;

function guideMonths(season: string | undefined): number[] {
  const m = season === undefined ? null : GUIDE_SEASON.exec(season);
  if (!m) return [];
  const from = MONTHS.indexOf(m[1]);
  const to = MONTHS.indexOf(m[2]);
  if (from < 0 || to < 0 || from === to) return [];
  const months: number[] = [];
  for (let i = from; ; i = (i + 1) % 12) {
    months.push(i);
    if (i === to) return months;
  }
}

// A set of months as runs within Jan→Dec; one that wraps the new year
// becomes two, because the row of cells does not wrap.
function spans(months: number[]): MonthSpan[] {
  const out: MonthSpan[] = [];
  for (const i of [...months].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && last.to === i - 1) last.to = i;
    else out.push({ from: i, to: i });
  }
  return out;
}

const named = (months: number[]): string => list(months.map((i) => MONTHS[i]));
const stretchName = (run: number[]): string =>
  run.length === 1 ? MONTHS[run[0]] : `${MONTHS[run[0]]}–${MONTHS[run[run.length - 1]]}`;
const are = (months: number[]): string => (months.length === 1 ? "is" : "are");

/**
 * The year as twelve cells shaded by mean rainfall. `guideSeason` is a
 * record's `bestSeason`; only a hand-entered one ("Oct–Feb") is bracketed,
 * and where it and the rainfall name different months the text says which
 * (CON-DATA-003). Returns nothing for rainfall that is not twelve amounts.
 *
 * `season` is required so no caller can forget it. On high ground a dry month
 * can be deep in snow, so rainfall says nothing about when to go (spec 46);
 * "unknown" keeps the rain and drops the drier stretch, bracket and words.
 */
export function yearDrawing(
  monthly: MonthlyRain | undefined,
  opts: { season: "rainfall" | "unknown"; month0?: number; guideSeason?: string },
): YearDrawing | undefined {
  if (!monthly || monthly.length !== 12 || monthly.some((m) => !isNum(m) || m < 0)) {
    return undefined;
  }
  const max = Math.max(...monthly);
  const wettest = Math.round(max); // 0 for a trace too small to print
  const cells = monthly.map((mm, i) => ({
    month: MONTHS[i],
    mm: Math.round(mm),
    opacity: wettest > 0 ? Math.round((0.1 + (0.9 * mm) / max) * 100) / 100 : 0.1,
  }));

  const known = opts.season === "rainfall";
  const dry = known ? driestMonths(monthly) : [];
  const guide = guideMonths(opts.guideSeason);
  const now =
    Number.isInteger(opts.month0) && opts.month0! >= 0 && opts.month0! <= 11
      ? opts.month0
      : undefined;

  const text = [`Mean rain by month, Jan to Dec, in mm: ${cells.map((c) => c.mm).join(", ")}.`];
  if (wettest > 0) text.push(`Each month is shaded against the wettest here, ${wettest} mm.`);
  // Twelve dry months are each under 25 mm; eleven can sit beside a downpour.
  const stretch = dry.length > 0 && dry.length < 12;
  if (!known) {
    text.push(
      "The season to go is not known here: these are rainfall figures, " +
        "and a dry month is not necessarily a safe one.",
    );
  } else if (dry.length === 0) text.push("By rainfall no month is markedly drier than the rest.");
  else if (!stretch) text.push("Little rain all year.");
  else text.push(`Drier stretch by rainfall: ${stretchName(dry)}.`);

  if (guide.length > 0) {
    text.push(`Guide season: ${opts.guideSeason}.`);
    if (stretch) {
      const guideOnly = guide.filter((i) => !dry.includes(i));
      const rainOnly = dry.filter((i) => !guide.includes(i));
      if (guideOnly.length > 0) {
        text.push(
          `${named(guideOnly)} ${are(guideOnly)} in the guide season but outside the drier stretch.`,
        );
      }
      if (rainOnly.length > 0) {
        text.push(
          `${named(rainOnly)} ${are(rainOnly)} in the drier stretch but outside the guide season.`,
        );
      }
    }
  }
  if (now !== undefined) text.push(`This month, ${MONTHS[now]}, averages ${cells[now].mm} mm.`);

  return { cells, now, drier: spans(dry), guide: spans(guide), text: text.join(" ") };
}

// ── The day ─────────────────────────────────────────────────────────────────

export interface DayDrawing {
  /** Sunrise, sunset and when to leave, as fractions of the 24-hour IST day. */
  rise: number;
  set: number;
  leave?: number;
  text: string;
}

const DAY_MIN = 1440;
const IST_OFFSET_MIN = 330;

// Whole minutes since IST midnight, cut the way `toIstClock` cuts them, so a
// duration worked out here matches the clock times printed beside it.
function istMinutes(t: Date): number {
  const min = Math.floor(t.getTime() / 60_000) + IST_OFFSET_MIN;
  return ((min % DAY_MIN) + DAY_MIN) % DAY_MIN;
}

function clock(minutes: number): string {
  const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
  const mm = String(minutes % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

/**
 * The day as a 24-hour bar with daylight marked. `trip` is `tripDistance`'s
 * answer (spec 05): only a road distance carries a drive time, and it was
 * always measured from `ROAD_ORIGIN`, so that is the place the text names.
 * With one, the bar also marks when to leave to finish the drive by sunrise.
 * That counts the drive and nothing else: no record holds how long the walk up
 * takes (spec 44, out of scope), so the text says the walk is not counted. The
 * times are for whatever date `sun` was worked out for; the caller names it.
 */
export function dayDrawing(sun: SunTimes, trip?: TripDistance): DayDrawing | undefined {
  if (sun.kind !== "normal") return undefined;
  const rise = istMinutes(sun.rise);
  const set = istMinutes(sun.set);
  // Not `set <= rise`: an invalid date is NaN, which would pass that.
  if (!(set > rise)) return undefined;

  let text = `Daylight from ${clock(rise)} to ${clock(set)} IST, ${formatMinutes(set - rise)}.`;
  let leave: number | undefined;
  const driveMin = trip?.byRoad && isNum(trip.driveMin) ? Math.round(trip.driveMin) : 0;
  if (driveMin > 0 && driveMin <= rise) {
    leave = rise - driveMin;
    text +=
      ` To finish the drive by sunrise, leave ${ROAD_ORIGIN.name} by ${clock(leave)}: ` +
      `it is ${formatMinutes(driveMin)} by the route planner's estimate, ` +
      "and the walk up is not counted.";
  }

  return {
    rise: rise / DAY_MIN,
    set: set / DAY_MIN,
    ...(leave === undefined ? {} : { leave: leave / DAY_MIN }),
    text,
  };
}
