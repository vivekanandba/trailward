/**
 * Which treks get a static page, and what they are called (spec 35). Shared by
 * build-sitemap and build-pages so the crawl surface and the generated files
 * can never disagree.
 *
 * Quality over volume: a dump of 120k stub pages is spam, not coverage. A
 * record earns a page by being curated, by carrying real prose or media, or by
 * being the strongest named summit in its 1° cell — the last rule spreads
 * coverage geographically instead of clustering it all on Bengaluru.
 */
import type { Trek } from "../../src/lib/trek";
import { NO_SEASON, seasonOf, seasonWithheld } from "../../src/lib/altitude";

/** A name folded to its URL form: "Kumāra Parvatha" → "kumara-parvatha"; "" if no Latin letters. */
export function foldName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // strip combining marks: Kumāra → Kumara
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** URL-safe, lowercase, diacritics folded. Falls back to the record id. */
export function slugFor(trek: Trek): string {
  return foldName(trek.name) || trek.id;
}

const hasProse = (t: Trek): boolean =>
  Boolean(t.highlights?.trim() || t.historicalNote?.text?.trim() || t.image?.url);

/** A page titled "Unnamed peak (~912 m)" has nothing to rank for. */
const isUnnamed = (t: Trek): boolean => t.name.startsWith("Unnamed");

/** Does this record earn a page on its own merits (rules 1 and 2)? */
export function qualifies(trek: Trek): boolean {
  if (isUnnamed(trek)) return false;
  return trek.tier === "curated" || hasProse(trek);
}

const rank = (t: Trek): number => (t.discoveryScore ?? -1) * 1000 + (t.reliefM ?? 0);

export interface QualifyOptions {
  /** Named summits topped up per 1° cell (rule 3). */
  topPerCell?: number;
}

/**
 * The full page set, deterministic in input order, with slug collisions
 * disambiguated by appending the record id rather than dropping a page.
 */
export function qualifyingTreks(treks: Trek[], opts: QualifyOptions = {}): Trek[] {
  const topPerCell = opts.topPerCell ?? 3;
  const chosen = new Map<string, Trek>();
  for (const t of treks) {
    if (qualifies(t)) chosen.set(t.id, t);
  }

  // Rule 3: per-cell top-up, so coverage is spread across the country.
  const byCell = new Map<string, Trek[]>();
  for (const t of treks) {
    if (isUnnamed(t) || chosen.has(t.id)) continue;
    const key = `${Math.floor(t.lat)}:${Math.floor(t.lng)}`;
    (byCell.get(key) ?? byCell.set(key, []).get(key)!).push(t);
  }
  for (const list of byCell.values()) {
    list.sort((a, b) => rank(b) - rank(a) || a.id.localeCompare(b.id));
    for (const t of list.slice(0, topPerCell)) chosen.set(t.id, t);
  }

  // Preserve dataset order so successive builds diff cleanly.
  return treks.filter((t) => chosen.has(t.id));
}

/**
 * Record id → the slug its page is written at. PURE: collision resolution
 * lives here rather than in module state, so repeated calls cannot drift and
 * two callers (sitemap, generator) always agree. Collisions ("Nandi Hills"
 * twice) disambiguate by appending the record id — a silently overwritten
 * page is a lost page.
 */
export function slugMap(treks: Trek[]): Map<string, string> {
  const counts = new Map<string, number>();
  const out = new Map<string, string>();
  for (const t of treks) {
    const base = slugFor(t);
    const n = counts.get(base) ?? 0;
    counts.set(base, n + 1);
    out.set(t.id, n === 0 ? base : `${base}-${t.id}`);
  }
  return out;
}

/**
 * The ONLY directory the page generator may recursively clean.
 *
 * This *derives* the path rather than checking one the caller supplied
 * (CON-PROC-006 — guard destructive actions by construction, not by
 * convention). An earlier version took `dir` and `repoRoot` as two separate
 * arguments and compared them, which constrained nothing: the same caller
 * chose both, so any pair that agreed passed. Now a caller can only choose the
 * repo root, and the `/dist/t` suffix is not theirs to name.
 *
 * Symlinks are the other half of the guard and cannot be handled by string
 * comparison at all — `nodeIO.removeDir` resolves the path and refuses when it
 * lands elsewhere.
 */
export function cleanTargetFor(repoRoot: string): string {
  const root = repoRoot.replace(/\/+$/, "");
  if (!root.startsWith("/") || root.split("/").includes("..")) {
    throw new Error(`refusing to clean: ${repoRoot} is not an absolute repo root`);
  }
  return `${root}/dist/t`;
}

/**
 * Content pages, derived from the `content/` listing plus the generated ones.
 *
 * Single source of truth on purpose: build-pages writes these and build-sitemap
 * advertises them, and when the list was hardcoded in the sitemap the two could
 * disagree silently — adding content/faq.md shipped a page no sitemap listed,
 * and deleting content/about.md advertised a URL that 404s. Both stayed green.
 */
export const GENERATED_CONTENT_SLUGS = ["data"] as const;

export function contentSlugs(contentFiles: string[]): string[] {
  const authored = contentFiles.filter((f) => f.endsWith(".md")).map((f) => f.replace(/\.md$/, ""));
  return [...new Set([...authored, ...GENERATED_CONTENT_SLUGS])].sort();
}

/** Every free-text field a trek page prints. A new one belongs here too. */
const PRINTED: Record<string, (t: Trek) => string | undefined> = {
  name: (t) => t.name,
  type: (t) => t.type?.join(", "),
  season: (t) => (seasonWithheld(t) ? NO_SEASON : seasonOf(t)),
  nearestTown: (t) => t.nearestTown,
  landCover: (t) => t.landCover,
  highlights: (t) => t.highlights,
  note: (t) => t.historicalNote?.text,
  noteSource: (t) => t.historicalNote?.source,
  attribution: (t) => t.image?.attribution,
  sources: (t) => t.sources?.join(" "),
};

/** The longest stretch a browser will not break by itself: no space or hyphen. */
const longestRun = (s: string): number =>
  Math.max(...s.split(/[\s-]+/).map((part) => [...part].length));

/**
 * The records whose pages are likeliest to scroll sideways on a phone (spec 35):
 * for each printed field, the one with the longest unbroken run and the one with
 * the longest text, and the same for names in a non-Latin script. Ties go to the
 * lower id, so the sample depends on the dataset alone.
 */
export function widestTreks(pages: Trek[]): Trek[] {
  const chosen = new Map<string, Trek>();
  const pick = (from: Trek[], text: (t: Trek) => string | undefined): void => {
    for (const size of [longestRun, (s: string) => [...s].length]) {
      let best: { t: Trek; n: number } | undefined;
      for (const t of from) {
        const n = size(text(t) ?? "");
        if (n > 0 && (!best || n > best.n || (n === best.n && t.id < best.t.id))) best = { t, n };
      }
      if (best) chosen.set(best.t.id, best.t);
    }
  };
  for (const text of Object.values(PRINTED)) pick(pages, text);
  pick(
    pages.filter((t) => /(?!\p{Script=Latin})\p{L}/u.test(t.name)),
    PRINTED.name,
  );
  return [...chosen.values()];
}
