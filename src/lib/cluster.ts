// Dependency-free proximity clustering for map markers (spec 04). Groups treks
// into square grid cells of `step` degrees and returns one entry per non-empty
// cell with the centroid + members. Pure (no Leaflet) so it is unit-testable;
// TrekMap clusters the views shouldCluster names.
import type { Trek } from "./trek";

// A handful of pins never clusters (the curated sets are about 16).
const CLUSTER_THRESHOLD = 24;
/** From this zoom on pins stand alone, unless there are too many to draw. */
export const CLUSTER_MAX_ZOOM = 11;
// Each pin is up to three SVG elements and a tooltip. The densest views of the
// data hold about 2,500 pins at zoom 11 and 780 at zoom 12.
const MAX_PINS = 300;

/** Whether a view of `count` treks at `zoom` is drawn as clusters. */
export function shouldCluster(count: number, zoom: number): boolean {
  return count > MAX_PINS || (count > CLUSTER_THRESHOLD && zoom < CLUSTER_MAX_ZOOM);
}

export interface TrekCluster {
  lat: number; // centroid latitude
  lng: number; // centroid longitude
  members: Trek[];
}

/** `alone` is the id of a trek that never joins a cluster: the selected one. */
export function clusterByGrid(treks: Trek[], step: number, alone?: string): TrekCluster[] {
  // A non-positive cell size means "don't cluster" — every trek stands alone.
  if (!(step > 0)) return treks.map((t) => ({ lat: t.lat, lng: t.lng, members: [t] }));

  const cells = new Map<string, Trek[]>();
  for (const t of treks) {
    const key = t.id === alone ? "" : `${Math.floor(t.lat / step)}:${Math.floor(t.lng / step)}`;
    const arr = cells.get(key);
    if (arr) arr.push(t);
    else cells.set(key, [t]);
  }

  return [...cells.values()].map((members) => ({
    lat: members.reduce((s, m) => s + m.lat, 0) / members.length,
    lng: members.reduce((s, m) => s + m.lng, 0) / members.length,
    members,
  }));
}
