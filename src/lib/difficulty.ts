// Single source of truth for difficulty → colour (spec 08). Markers, badges,
// and the detail card all read from here so they can never drift apart.
import type { Difficulty } from "./trek";

// Green/amber/red, read as easy/moderate/hard. NOT distinguishable by colour
// alone under red-green colour blindness (issue #111: under simulated
// deuteranopia two of the three are 2.0 OKLab ΔE apart, against a target of 8),
// so never show one without its word or its shape (markers.ts). Each is dark
// enough that white text on it meets WCAG AA (≥4.5:1), since badges render
// white-on-colour (Moderate darkened from #ed6c02, which was ~2.8:1).
export const DIFFICULTY_COLORS: Record<Difficulty, string> = {
  Easy: "#2e7d32", // green  (~4.6:1 on white)
  Moderate: "#b45309", // amber (~5.0:1 on white)
  Hard: "#c62828", // red    (~5.3:1 on white)
};

// Discovery / unknown-difficulty treks (community, unverified).
export const DISCOVERY_COLOR = "#64748b"; // slate grey

export function difficultyColor(difficulty?: Difficulty): string {
  return difficulty ? DIFFICULTY_COLORS[difficulty] : DISCOVERY_COLOR;
}

export function difficultyLabel(difficulty?: Difficulty): string {
  return difficulty ?? "Unverified";
}
