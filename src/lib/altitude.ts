/**
 * What the app may say about a high summit (spec 46). `estimatedDifficulty`
 * comes from slope and relief within 450 m, and a derived `bestSeason` from
 * rainfall alone; neither knows about thin air, snow or cold. The decision is
 * made here, when a record is READ, so a stale or re-baked dataset cannot get
 * past it. Every surface asks this module, never the raw fields
 * (scripts/high-altitude.test.ts checks).
 */
import { isDerivedSeason } from "./climate";
import { difficultyLabel } from "./difficulty";
import type { Difficulty, Trek } from "./trek";

/**
 * From here up no grade is worked out from terrain: the "very high" band,
 * where severe altitude illness is most common (sources in spec 46 §B).
 */
export const UNGRADED_FROM_M = 3500;

/**
 * From here up, in the north, no season is worked out from rainfall: the
 * lowest winter snow line measured there (sources in spec 46 §C).
 */
export const SNOW_LINE_M = 2480;
/** Splits the tropical southern hills this high (all south of 12°N), which the
 *  snow-line study says nothing about, from the northern ones (all from 23°N). */
export const SNOW_LINE_FROM_LAT = 20;

export type Grade =
  | { kind: "curated"; difficulty: Difficulty }
  | { kind: "estimated"; difficulty: Difficulty }
  | { kind: "high-altitude" }
  | { kind: "unknown" };

/**
 * A person's grade always stands; a computed one only below UNGRADED_FROM_M.
 * An unknown height (missing, null, NaN) gets none: it could be up there.
 */
export function gradeOf(t: Pick<Trek, "difficulty" | "estimatedDifficulty" | "elevationM">): Grade {
  if (t.difficulty) return { kind: "curated", difficulty: t.difficulty };
  if (!Number.isFinite(t.elevationM)) return { kind: "unknown" };
  if (t.elevationM! >= UNGRADED_FROM_M) return { kind: "high-altitude" };
  if (t.estimatedDifficulty) return { kind: "estimated", difficulty: t.estimatedDifficulty };
  return { kind: "unknown" };
}

/** The grade to filter, count and colour by; undefined when there is none. */
export function gradedDifficulty(t: Parameters<typeof gradeOf>[0]): Difficulty | undefined {
  const g = gradeOf(t);
  return "difficulty" in g ? g.difficulty : undefined;
}

/**
 * From here up the forecast grid's wind is not shown (spec 06 "Wind"): it is
 * for open ground in the wider area, and can read calm in a summit gale.
 */
export const NO_WIND_FROM_M = 2500;

/** True where that wind could mislead, also when the height is unknown. */
export function windWithheld(elevationM?: number): boolean {
  return !Number.isFinite(elevationM) || elevationM! >= NO_WIND_FROM_M;
}

export const NOT_GRADED = "Not graded: high altitude";

/** "Easy", "est. Easy", "Not graded: high altitude" or "Unverified". */
export function gradeLabel(t: Parameters<typeof gradeOf>[0]): string {
  const g = gradeOf(t);
  if (g.kind === "high-altitude") return NOT_GRADED;
  if (g.kind === "estimated") return `est. ${g.difficulty}`;
  return difficultyLabel(g.kind === "curated" ? g.difficulty : undefined);
}

export const NO_SEASON = "Not given: depends on snow, not only rain";

/** True where rainfall cannot say when to go, and nobody has said it by hand.
 *  In the north an unknown height counts as high. */
export function seasonWithheld(
  t: Pick<Trek, "tier" | "bestSeason" | "elevationM" | "lat">,
): boolean {
  if (Number.isFinite(t.elevationM) && t.elevationM! < SNOW_LINE_M) return false;
  if (t.lat < SNOW_LINE_FROM_LAT) return false;
  // build:data also gives a curated trek without a season the derived one.
  return !(t.tier === "curated" && t.bestSeason && !isDerivedSeason(t.bestSeason));
}

/** The season to show, or undefined when there is none or it is withheld. */
export function seasonOf(t: Parameters<typeof seasonWithheld>[0]): string | undefined {
  return seasonWithheld(t) ? undefined : t.bestSeason;
}
