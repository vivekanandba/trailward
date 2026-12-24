/**
 * How far a record may move and still be the same summit: a terrain rescan
 * shifts a detected peak by at most a few DEM pixels (spec 27). Shared by
 * discovery's preservation, build:data's fold and the drift guard, in a module
 * of its own so none loads another's dependencies to read one rule. It also
 * holds DISCOVERY_CARRIED, the fields discovery carries and the refresh guards.
 */
import type { Trek } from "../../src/lib/trek";
import { distanceFrom } from "../../src/lib/distance";

export const CARRYOVER_KM = 0.12; // ~3 z12 pixels

// The previous record is not validated yet: a missing `sources` must read as
// "different", not crash before validation can name the record.
const sourcesOf = (t: Trek): string[] => (Array.isArray(t.sources) ? [...t.sources].sort() : []);

/** Whether two records describe the same summit's position (spec 10, spec 27). */
export function samePlace(prev: Trek, next: Trek): boolean {
  return distanceFrom(prev, next) <= CARRYOVER_KM;
}

/**
 * Whether a curated record's photo carries from `prev` to `next` (spec 10):
 * the same place and the same cited sources. When it does not, the fold drops
 * the photo on purpose and the drift guard must not call that a loss.
 */
export function photoCarries(prev: Trek, next: Trek): boolean {
  return (
    samePlace(prev, next) && JSON.stringify(sourcesOf(prev)) === JSON.stringify(sourcesOf(next))
  );
}

/**
 * What discovery carries from the previous dataset when this run did not
 * produce it (spec 10, spec 25). One list, shared with the drift guard: a
 * same-id record that lost any of these means the carry broke.
 */
export const DISCOVERY_CARRIED = [
  "bestSeason",
  "landCover",
  "historicalNote",
  "hillFeatures",
  "protectedArea",
  "heritage",
  // Fetched best-effort every run (nearest article, nearby Commons photos,
  // nearest town): a lookup that misses this week is not evidence the photo
  // or text is gone. The 2026-11-07 refresh lost 21 photos this way: 16
  // pages that rested on them went too, and a neighbour's lost photo pushed
  // a 17th out of its cell (spec 10).
  "image",
  "gallery",
  "highlights",
  "nearestTown",
  // Asked only for each region's top-ranked peaks, so a peak that slips a rank
  // is not asked at all; and one empty answer is not evidence a path is gone.
  // Each says when OSM last returned it, `seenOn` (spec 14).
  "trail",
  "pois",
] as const;

type Carried = (typeof DISCOVERY_CARRIED)[number];

/**
 * Whether discovery carries `field` from `prev` to `next`. A path and the
 * parking beside it are geometry measured from the summit, so an id that now
 * points somewhere else does not carry them; the rest go by id as before. The
 * carry and the drift guard share this, so they cannot disagree.
 */
export function carries(field: Carried, prev: Trek, next: Trek): boolean {
  return (field !== "trail" && field !== "pois") || samePlace(prev, next);
}

/**
 * `fresh`, with the climb measured before when this run got the same path but
 * no elevations for it. A path that changed keeps nothing: the old profile is
 * of other ground.
 */
export function withKnownClimb(fresh: Trek["trail"], prev: Trek["trail"]): Trek["trail"] {
  if (!fresh || fresh.profile || !prev?.profile) return fresh;
  if (JSON.stringify(fresh.coords) !== JSON.stringify(prev.coords)) return fresh;
  return { ...fresh, gainM: prev.gainM, profile: prev.profile };
}
