// Region overview aggregate (spec 15). Pure — summarises the peaks currently in
// view for a compact stats card. Difficulty counts fall back to the terrain
// estimate so discovery peaks are included.
import { gradeOf } from "./altitude";
import type { Difficulty, Trek } from "./trek";

export interface RegionStats {
  count: number;
  spread: Record<Difficulty, number>;
  tooHigh: number; // not graded because of altitude (spec 46)
  highestM?: number;
  maxReliefM?: number;
  topGem?: { name: string; score: number };
}

/** `gems`: the ids from hiddenGemIds, best first (spec 15). */
export function regionStats(treks: Trek[], gems: ReadonlySet<string>): RegionStats {
  const spread: Record<Difficulty, number> = { Easy: 0, Moderate: 0, Hard: 0 };
  let tooHigh = 0;
  let highestM: number | undefined;
  let maxReliefM: number | undefined;
  const gemRank = new Map([...gems].map((id, i) => [id, i]));
  let topRank = Infinity;
  let topGem: { name: string; score: number } | undefined;

  for (const t of treks) {
    const grade = gradeOf(t);
    if ("difficulty" in grade) spread[grade.difficulty] += 1;
    else if (grade.kind === "high-altitude") tooHigh += 1;
    if (t.elevationM !== undefined) highestM = Math.max(highestM ?? -Infinity, t.elevationM);
    if (t.reliefM !== undefined) maxReliefM = Math.max(maxReliefM ?? -Infinity, t.reliefM);
    const rank = gemRank.get(t.id) ?? Infinity;
    if (t.discoveryScore !== undefined && rank < topRank) {
      topRank = rank;
      topGem = { name: t.name, score: t.discoveryScore };
    }
  }

  return { count: treks.length, spread, tooHigh, highestM, maxReliefM, topGem };
}
