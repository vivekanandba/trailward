/**
 * Every record in the shipped dataset, through every surface that words a
 * grade or a season (spec 46 R3). It reads the real file, because the fault
 * was in what the real file made the site say about real mountains.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  gradeLabel,
  NO_SEASON,
  NOT_GRADED,
  seasonOf,
  SNOW_LINE_FROM_LAT,
} from "../src/lib/altitude";
import { applyFilters, DEFAULT_FILTERS } from "../src/lib/filters";
import { isDerivedSeason } from "../src/lib/climate";
import { regionStats } from "../src/lib/regionStats";
import { DEFAULT_ORIGIN, type Trek } from "../src/lib/trek";
import { cardSvg } from "./lib/socialCard";
import { renderTrekPage } from "./lib/trekPage";

const root = resolve(__dirname, "..");
const treks = JSON.parse(readFileSync(join(root, "src/data/treks.json"), "utf8")) as Trek[];

// The cut-offs are written out here, not imported: a test that borrowed them
// would follow them wherever they were moved.
const high = treks.filter((t) => (t.elevationM ?? 0) >= 3500 && !t.difficulty);
const snowy = treks.filter(
  (t) => (t.elevationM ?? 0) >= 2480 && t.lat >= 20 && t.tier !== "curated",
);
const GRADE = /\b(Easy|Moderate|Hard)\b/;

/** The facts table only: a mountain's name or summary may hold any word. */
const table = (t: Trek) => /<table>[\s\S]*<\/table>/.exec(renderTrekPage(t, "x"))?.[0] ?? "";

describe("the shipped dataset up high", () => {
  it("has high summits with a baked terrain grade, or this file proves nothing", () => {
    expect(high.filter((t) => t.estimatedDifficulty === "Easy").length).toBeGreaterThan(100);
    expect(snowy.filter((t) => t.bestSeason).length).toBeGreaterThan(1000);
  });

  it("gives no high summit a grade: label, filter, stats", () => {
    expect(high.filter((t) => gradeLabel(t) !== NOT_GRADED).map((t) => t.id)).toEqual([]);
    const f = { ...DEFAULT_FILTERS, radiusKm: 1e6 };
    const graded = applyFilters(high, DEFAULT_ORIGIN, {
      ...f,
      difficulties: ["Easy", "Moderate", "Hard"],
    });
    expect(graded).toEqual([]);
    const stats = regionStats(high);
    expect(stats.spread).toEqual({ Easy: 0, Moderate: 0, Hard: 0 });
    expect(stats.tooHigh).toBe(high.length);
  });

  it("gives none a grade on its page or social card", () => {
    const bad = high.filter((t) => {
      const html = table(t);
      const card = cardSvg({ ...t, name: "Peak" }) ?? "";
      return !html.includes(NOT_GRADED) || GRADE.test(html) || !card || GRADE.test(card);
    });
    expect(bad.map((t) => t.id)).toEqual([]);
  });

  it("gives no season worked out from rain above the snow line", () => {
    expect(snowy.filter((t) => seasonOf(t) !== undefined).map((t) => t.id)).toEqual([]);
    const bad = snowy.filter((t) => {
      const html = table(t);
      return !html.includes(NO_SEASON) || /\((driest|little rain)\)/.test(html);
    });
    expect(bad.map((t) => t.id)).toEqual([]);
  });

  it("leaves every curated grade and season as the person wrote it", () => {
    const curated = treks.filter((t) => t.tier === "curated");
    expect(curated.length).toBeGreaterThan(0);
    for (const t of curated) {
      if (t.difficulty) expect(gradeLabel(t)).toBe(t.difficulty);
      if (t.bestSeason && !isDerivedSeason(t.bestSeason)) expect(seasonOf(t)).toBe(t.bestSeason);
    }
  });

  it("has no high hill near the latitude that splits the south from the north", () => {
    expect(SNOW_LINE_FROM_LAT).toBe(20);
    const between = treks.filter((t) => (t.elevationM ?? 0) >= 2480 && t.lat > 12 && t.lat < 23);
    expect(between.map((t) => `${t.id} ${t.lat}`)).toEqual([]);
  });
});

describe("no surface works out its own grade or season", () => {
  /**
   * Every file that names a raw field or a function that computes one, and
   * which. A new name in this list needs a reason why nobody is shown it.
   */
  const ALLOWED: Record<string, string[]> = {
    // Decides (spec 46), validates the record's shape, and does the computing.
    "src/lib/altitude.ts": ["bestSeason", "estimatedDifficulty"],
    "src/lib/trek.ts": ["bestSeason", "estimatedDifficulty"],
    "src/lib/terrain.ts": ["estimateDifficulty"],
    "src/lib/climate.ts": ["bestSeasonFrom", "driestMonths", "dryMonths", "seasonFor"],
    "src/lib/voice.ts": ["bestSeasonFrom", "driestMonths", "dryMonths", "seasonSentence"],
    // Uses both only where the season is not withheld (TrekDetail.test.tsx).
    "src/components/TrekDetail.tsx": ["driestMonths", "seasonSentence"],
    // Asks seasonWithheld first: no month is called drier where snow decides, and
    // a season is shown only through seasonOf (drawings.test.ts).
    "src/lib/drawings.ts": ["bestSeason", "dryMonths"],
    // Names the field in a type; counts through seasonOf.
    "scripts/lib/contentPage.ts": ["bestSeason"],
    // The pipeline: bakes the raw inputs, shows nobody anything.
    "scripts/build-climate.ts": ["bestSeason", "seasonFor"],
    "scripts/build-data.ts": ["bestSeason", "estimatedDifficulty", "seasonFor"],
    "scripts/build-detect.ts": ["estimateDifficulty", "estimatedDifficulty"],
    "scripts/build-summits-extra.ts": ["estimateDifficulty", "estimatedDifficulty"],
    "scripts/check-enrichment-drift.ts": ["bestSeason"],
    "scripts/discover-precompute.ts": ["estimateDifficulty", "estimatedDifficulty"],
    "scripts/geonames/build-geonames.ts": ["estimateDifficulty", "estimatedDifficulty"],
    "scripts/lib/carryover.ts": ["bestSeason"],
    "scripts/seed/bangalore.ts": ["bestSeason"],
    "scripts/sources/geonames.ts": ["estimatedDifficulty"],
  };
  const RAW =
    /\b(bestSeason|bestSeasonFrom|driestMonths|dryMonths|estimateDifficulty|estimatedDifficulty|seasonFor|seasonSentence)\b/g;
  // Any mention counts, so destructuring and `t["bestSeason"]` do too. Comments
  // do not; `://` is kept so a URL does not hide the rest of its line.
  const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

  it("names them only in the files listed here", () => {
    const found: Record<string, string[]> = {};
    for (const dir of ["src", "scripts"]) {
      for (const f of readdirSync(join(root, dir), { recursive: true }) as string[]) {
        if (!/\.tsx?$/.test(f) || /\.test\.tsx?$/.test(f)) continue;
        const names = code(readFileSync(join(root, dir, f), "utf8")).match(RAW);
        if (names) found[`${dir}/${f}`] = [...new Set(names)].sort();
      }
    }
    expect(
      found,
      "A file names a raw grade or season field, or no longer does. To show one, use gradeOf or " +
        "seasonOf (src/lib/altitude.ts). If the file must name it, list it in ALLOWED above with " +
        "the reason nobody is shown the raw value; if it stopped, remove its entry",
    ).toEqual(ALLOWED);
  });
});
