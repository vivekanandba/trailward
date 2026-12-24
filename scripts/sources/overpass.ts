/**
 * Overpass (OSM) peaks for the build-time pipeline (spec 02). The PARSER is the
 * same pure `parsePeaks` the browser uses for live discovery (spec 03) — one
 * parser, two callers. This module only adds the build-time fetch wrapper.
 */
import type { Origin } from "../../src/lib/trek";
import { parsePeaks, type ParsedPeak } from "../../src/lib/overpass";
import type { LatLng } from "../../src/lib/terrain";
import { fetchJson, RATE_LIMIT_BACKOFF_MS, sleep } from "./http";

export { parsePeaks };

// Primary endpoint plus a mirror: the public Overpass instances 429/504 under
// load, so we fail over rather than dropping a whole region.
const OVERPASS_URLS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

export async function fetchOverpass(
  query: string,
  fetchImpl: typeof fetchJson = fetchJson,
): Promise<unknown> {
  // Every endpoint's reason, not only the last one's: the mirror's error page
  // once hid what the primary had said for a whole refresh (spec 10).
  const failures: string[] = [];
  for (const url of OVERPASS_URLS) {
    try {
      const json = await fetchImpl<{ remark?: string }>(url, {
        method: "POST",
        body: query,
        headers: { "content-type": "text/plain" },
        // Overpass can be slow on dense / large-radius regions (e.g. Bengaluru at
        // 500 km, peaks+hills); give it well over the query's server-side timeout.
        timeoutMs: 240_000,
      });
      // Overpass reports server-side failures as HTTP 200 + a "remark" and an
      // EMPTY elements array — returning that as success silently turns a
      // timed-out sweep into "this region has no peaks". Treat it as a failure
      // so the mirror failover (and callers' band-splitting) engage.
      if (typeof json?.remark === "string" && /error|timed out/i.test(json.remark)) {
        throw new Error(`overpass remark: ${json.remark}`);
      }
      return json;
    } catch (err) {
      failures.push(`${new URL(url).hostname}: ${(err as Error).message}`);
    }
  }
  throw new Error(`every Overpass endpoint failed: ${failures.join(" | ")}`);
}

/** Time a whole run may still spend waiting for Overpass; shared by its queries. */
export interface Patience {
  leftMs: number;
}

// Doubling from one rate-limit window: a busy instance says `Retry-After: 60`.
const PATIENT_WAITS_MS = [1, 2, 4].map((n) => n * RATE_LIMIT_BACKOFF_MS);

/**
 * `fetchOverpass`, asked again after a real wait. For the few queries a whole
 * region rests on: both public instances turn requests away for a minute or so
 * at a time, and the seconds-long backoff in http.ts only sees one such moment.
 * Not for the per-peak queries, where minutes each would never finish.
 *
 * Bounded twice: by the waits above, and by `patience`, which waits and failed
 * retries both spend and no new wait may overrun, so a day-long outage cannot
 * push the run into its job timeout and lose the regions that did succeed.
 */
export async function fetchOverpassPatiently(
  query: string,
  patience: Patience,
  attempt: (query: string) => Promise<unknown> = fetchOverpass,
  clock: { now(): number; sleep(ms: number): Promise<void> } = { now: Date.now, sleep },
): Promise<unknown> {
  for (let i = 0; ; i++) {
    const started = clock.now();
    try {
      return await attempt(query);
    } catch (err) {
      // The first try costs what it always did; only retries are charged, and
      // before deciding whether there is time for another.
      if (i > 0) patience.leftMs -= clock.now() - started;
      const wait = PATIENT_WAITS_MS[i];
      if (wait === undefined || wait > patience.leftMs) throw err;
      console.warn(`[overpass] waiting ${wait / 1000} s to retry: ${(err as Error).message}`);
      await clock.sleep(wait);
      patience.leftMs -= wait;
    }
  }
}

/**
 * Fetch summits within radiusKm of an origin as parsed peaks. Includes both
 * `natural=peak` AND `natural=hill` — many South-Indian hills (bettas, gundus,
 * kondas) are tagged `hill`, so peaks-only misses them (spec 11). Server-side
 * timeout scales with radius so a large sweep doesn't return empty.
 */
export async function fetchPeaks(
  origin: Origin,
  radiusKm: number,
  patience: Patience,
): Promise<ParsedPeak[]> {
  const serverTimeout = radiusKm >= 300 ? 180 : 60;
  const around = `around:${radiusKm * 1000},${origin.lat},${origin.lng}`;
  const query = `[out:json][timeout:${serverTimeout}];(node(${around})[natural=peak];node(${around})[natural=hill];);out;`;
  return parsePeaks(await fetchOverpassPatiently(query, patience));
}

/** Pure parser: Overpass JSON → the lat/lng of every element (node or centroid). */
export function parseLatLngs(json: unknown): LatLng[] {
  const elements = (json as { elements?: unknown })?.elements;
  if (!Array.isArray(elements)) return [];
  const points: LatLng[] = [];
  for (const el of elements as {
    lat?: unknown;
    lon?: unknown;
    center?: { lat?: unknown; lon?: unknown };
  }[]) {
    const lat = Number(el?.lat ?? el?.center?.lat);
    const lng = Number(el?.lon ?? el?.center?.lon);
    if (!Number.isNaN(lat) && !Number.isNaN(lng)) points.push({ lat, lng });
  }
  return points;
}

/**
 * Tourism POIs (viewpoints, attractions, lodging, …) within radiusKm — an
 * amenity-density proxy for how developed/known an area is (spec 11 obscurity).
 */
export async function fetchTourismPoints(
  origin: Origin,
  radiusKm: number,
  patience: Patience,
): Promise<LatLng[]> {
  // A high-signal subset of tourism tags (lodging + attractions), so the query
  // stays light enough not to trip Overpass rate limits over a 150 km radius.
  const tags = "hotel|guest_house|hostel|resort|attraction|viewpoint|museum|camp_site|theme_park";
  const query = `[out:json][timeout:60];node(around:${radiusKm * 1000},${origin.lat},${origin.lng})[tourism~"^(${tags})$"];out;`;
  return parseLatLngs(await fetchOverpassPatiently(query, patience));
}
