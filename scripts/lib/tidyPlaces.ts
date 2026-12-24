/**
 * What the merged sources still get wrong once every pin is placed (spec 31):
 * an unnamed pin sitting on a hill another source names, one hill pinned twice
 * under the same name, and records that are not hills in India at all. Pure and
 * idempotent. Discovery runs it on every rebuild and `tidy:data` runs it on the
 * committed dataset, so the two cannot disagree. Curated records never change.
 */
import type { Trek, TrekImage } from "../../src/lib/trek";
import { hasEmail, photosOf, withoutEmail } from "../../src/lib/credit";
import { distanceFrom } from "../../src/lib/distance";
import { onlyOtherScript, withAltNames } from "../../src/lib/sourcedName";
import type { GeonamesSummit } from "../sources/geonames";
import { DISCOVERY_CARRIED } from "./carryover";
import { nameKey } from "./slugs";

export type NamedSummit = GeonamesSummit & { fullId?: string; sourceUrl?: string };

/** One record that is not a hill, and why. Matched on id AND name, so a node
 *  that OSM later gives a real name comes back by itself. The name is left out,
 *  and the id alone matches, when it names a private person. */
export interface NotAHill {
  id: string;
  name?: string;
  reason: string;
}

export interface TidyReport {
  named: { id: string; name: string; from: string }[];
  merged: { kept: string; dropped: string; name: string; metres: number }[];
  dropped: { id: string; name: string; reason: string }[];
  /** Ids whose photo credits held an email address. */
  credits: string[];
}

const NAME_REACH_KM = 0.25; // the listed dedupe distance: closer than this is one hill
export const SAME_NAME_KM = 0.3;

const isUnnamed = (t: { name: string }): boolean => /^unnamed\b/i.test(t.name);
const isOpen = (t: Trek): boolean => t.tier !== "curated"; // ours to change
const summitId = (s: NamedSummit): string => s.fullId ?? `gn-${s.id}`;

// Boxes that hold no Indian soil. India's mask is a density mask over GeoNames'
// India file (spec 27), and a few features that file puts near Pokhara open a
// hole in Nepal; these close it without a border file.
const NOT_INDIA = [
  // Central and eastern Nepal and Tibet: Uttarakhand ends west of 81.1° E, and
  // Sikkim starts east of 88.0° E.
  { latMin: 27.6, latMax: 32, lngMin: 83, lngMax: 87.9 },
  // Bangladesh's south-east and Myanmar: Mizoram ends at 21.94° N, the
  // Sundarbans' Indian half west of 89.1° E, the Andamans at 13.7° N.
  { latMin: 14.5, latMax: 21.9, lngMin: 89.2, lngMax: 97.5 },
] as const;

export const outsideIndia = (p: { lat: number; lng: number }): boolean =>
  NOT_INDIA.some(
    (b) => p.lat >= b.latMin && p.lat <= b.latMax && p.lng >= b.lngMin && p.lng <= b.lngMax,
  );

const CELL = 0.005; // ~490 m or more across India: both reaches fit the 3×3 block

/** Everything within `km` of a point, nearest first. */
function nearbyIndex<T extends { lat: number; lng: number }>(items: readonly T[]) {
  const grid = new Map<string, T[]>();
  for (const t of items) {
    const key = `${Math.floor(t.lat / CELL)}:${Math.floor(t.lng / CELL)}`;
    (grid.get(key) ?? grid.set(key, []).get(key)!).push(t);
  }
  return (p: { lat: number; lng: number }, km: number): { item: T; km: number }[] => {
    const x = Math.floor(p.lat / CELL);
    const y = Math.floor(p.lng / CELL);
    const at = { id: "", name: "", lat: p.lat, lng: p.lng };
    const out: { item: T; km: number }[] = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const item of grid.get(`${x + dx}:${y + dy}`) ?? []) {
          const d = distanceFrom(at, item);
          if (d <= km) out.push({ item, km: d });
        }
      }
    }
    return out.sort((a, b) => a.km - b.km);
  };
}

/**
 * An unnamed pin takes the name of a summit another source lists within 250 m.
 * That summit was dropped as the same hill, and its name used to go with it.
 * A summit names only its nearest unnamed pin, and none when a named record is
 * already that close to it.
 */
function nameUnnamedPins(treks: Trek[], summits: NamedSummit[], report: TidyReport): Trek[] {
  const pins = treks.filter((t) => isOpen(t) && !t.detected && isUnnamed(t));
  if (pins.length === 0) return treks;
  const nearNamed = nearbyIndex(treks.filter((t) => !t.detected && !isUnnamed(t)));
  const nearPin = nearbyIndex(pins);
  const claims = new Map<string, { summit: NamedSummit; km: number }>();
  for (const summit of summits) {
    if (isUnnamed(summit)) continue;
    const [pin] = nearPin(summit, NAME_REACH_KM);
    if (!pin || nearNamed(summit, NAME_REACH_KM).length > 0) continue;
    const held = claims.get(pin.item.id);
    if (!held || pin.km < held.km) claims.set(pin.item.id, { summit, km: pin.km });
  }
  return treks.map((t) => {
    const summit = claims.get(t.id)?.summit;
    if (!summit) return t;
    report.named.push({ id: t.id, name: summit.name, from: summitId(summit) });
    const altNames = withAltNames(summit.name, t.altNames, summit.altNames ?? []);
    const source = summit.sourceUrl ?? `https://www.geonames.org/${summit.id}`;
    return {
      ...t,
      name: summit.name,
      ...(altNames ? { altNames } : {}),
      sources: [...new Set([...t.sources, source])],
    };
  });
}

// Everything a duplicate may hand over. Never its position or height: two
// sources' figures for one hill are not ours to mix.
const HANDED_OVER = [...DISCOVERY_CARRIED, "trail", "pois"] as const;
const SOURCE_ORDER = ["manual-", "osm-", "osmx-", "gn-", "wd-"];
const sourceRank = (t: Trek): number => {
  const i = SOURCE_ORDER.findIndex((p) => t.id.startsWith(p));
  return i < 0 ? SOURCE_ORDER.length : i;
};
const richness = (t: Trek): number =>
  [...HANDED_OVER, "altNames" as const, "reliefM" as const].filter((f) => t[f] !== undefined)
    .length;

/** Same-named, non-detected records in pairs up to `km` apart, nearest first. */
export function sameNamePairs(treks: Trek[], km: number): { a: Trek; b: Trek; km: number }[] {
  const groups = new Map<string, Trek[]>();
  for (const t of treks) {
    if (t.detected || isUnnamed(t)) continue;
    const key = nameKey(t);
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(t);
  }
  const out: { a: Trek; b: Trek; km: number }[] = [];
  for (const list of groups.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const d = distanceFrom(list[i], list[j]);
        if (d <= km) out.push({ a: list[i], b: list[j], km: d });
      }
    }
  }
  return out.sort((x, y) => x.km - y.km || (x.a.id < y.a.id ? -1 : 1));
}

/**
 * One hill under one name, pinned by two sources within 300 m, becomes one
 * record. The one kept is, in order: hand-added, already in the dataset (so a
 * rebuild keeps last week's choice), the one whose page has a URL, the richer,
 * then the better source. It takes what it lacks from the other.
 */
function mergeSameName(
  treks: Trek[],
  known: ReadonlySet<string>,
  hasPage: ReadonlySet<string>,
  report: TidyReport,
): Trek[] {
  const pairs = sameNamePairs(treks.filter(isOpen), SAME_NAME_KM);
  if (pairs.length === 0) return treks;
  const rank = (t: Trek): number[] => [
    t.id.startsWith("manual-") ? 0 : 1,
    known.has(t.id) ? 0 : 1,
    hasPage.has(t.id) ? 0 : 1,
    -richness(t),
    sourceRank(t),
  ];
  const before = (a: Trek, b: Trek): boolean => {
    const [x, y] = [rank(a), rank(b)];
    const i = x.findIndex((v, k) => v !== y[k]);
    return i < 0 ? a.id < b.id : x[i] < y[i];
  };
  const now = new Map(treks.map((t) => [t.id, t]));
  for (const { a, b, km } of pairs) {
    const [p, q] = [now.get(a.id), now.get(b.id)];
    if (!p || !q) continue; // one side is already merged away
    const [keep, drop] = before(p, q) ? [p, q] : [q, p];
    const out: Trek = { ...keep, sources: [...new Set([...keep.sources, ...drop.sources])] };
    for (const f of HANDED_OVER) {
      if (out[f] === undefined && drop[f] !== undefined) {
        (out as unknown as Record<string, unknown>)[f] = drop[f];
      }
    }
    const altNames = withAltNames(keep.name, keep.altNames, [drop.name, ...(drop.altNames ?? [])]);
    if (altNames) out.altNames = altNames;
    now.set(keep.id, out);
    now.delete(drop.id);
    report.merged.push({
      kept: keep.id,
      dropped: drop.id,
      name: keep.name,
      metres: Math.round(km * 1000),
    });
  }
  return treks.flatMap((t) => now.get(t.id) ?? []);
}

/** A photo already in the dataset is carried over, so its credit is cleaned here too. */
function cleanCredits(treks: Trek[], report: TidyReport): Trek[] {
  const clean = (p: TrekImage): TrekImage => ({ ...p, attribution: withoutEmail(p.attribution) });
  return treks.map((t) => {
    if (!isOpen(t) || !photosOf(t).some((p) => hasEmail(p.attribution))) return t;
    report.credits.push(t.id);
    return {
      ...t,
      ...(t.image ? { image: clean(t.image) } : {}),
      ...(t.gallery ? { gallery: t.gallery.map(clean) } : {}),
    };
  });
}

export function tidyPlaces(
  treks: Trek[],
  opts: {
    summits: NamedSummit[];
    notHills: NotAHill[];
    /** Ids in the dataset before this run. */
    known: ReadonlySet<string>;
    /** Ids whose page URL is recorded (spec 35). */
    hasPage: ReadonlySet<string>;
  },
): { treks: Trek[]; report: TidyReport } {
  const report: TidyReport = { named: [], merged: [], dropped: [], credits: [] };
  const listed = new Map(opts.notHills.map((n) => [n.id, n]));
  const whyNot = (id: string, p: { name: string; lat: number; lng: number }) => {
    if (outsideIndia(p)) return "outside India";
    const n = listed.get(id);
    return n && (n.name ?? p.name) === p.name ? n.reason : undefined;
  };
  const kept = treks.filter((t) => {
    const reason = isOpen(t) ? whyNot(t.id, t) : undefined;
    const entry = listed.get(t.id);
    const name = entry && entry.name === undefined ? "(name withheld)" : t.name;
    if (reason) report.dropped.push({ id: t.id, name, reason });
    return !reason;
  });
  const summits = opts.summits.filter((s) => !whyNot(summitId(s), s));
  const named = nameUnnamedPins(kept, summits, report);
  const merged = mergeSameName(named, opts.known, opts.hasPage, report);
  return { treks: cleanCredits(merged, report), report };
}

/**
 * What is still wrong, counted for the ratchet in validate-data. Pins read live
 * from OSM each week (`osm-`) are left out of the counts a stranger's edit can
 * raise overnight; every other source changes only in a reviewed commit.
 */
export function countDefects(
  treks: Trek[],
): Record<"otherScript" | "atOrBelowSea" | "twins", number> {
  const ours = treks.filter((t) => isOpen(t) && !t.id.startsWith("osm-"));
  return {
    otherScript: ours.filter((t) => onlyOtherScript(t.name)).length,
    atOrBelowSea: ours.filter((t) => t.elevationM !== undefined && t.elevationM <= 0).length,
    twins: sameNamePairs(treks.filter(isOpen), SAME_NAME_KM).length,
  };
}
