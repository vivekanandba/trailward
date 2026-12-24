// Geocoding via Nominatim (spec 03). Free, no key. Honors usage policy with a
// descriptive User-Agent, a limited result count, one request a second and no
// repeats; searching only when asked is the caller's job (the origin picker).
export interface GeocodeResult {
  name: string;
  lat: number;
  lng: number;
  displayName: string;
}

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";

/** Pure parser: Nominatim JSON → GeocodeResult[], dropping malformed rows. */
export function parseGeocode(json: unknown): GeocodeResult[] {
  if (!Array.isArray(json)) return [];
  const results: GeocodeResult[] = [];
  for (const row of json) {
    const lat = Number(row?.lat);
    const lng = Number(row?.lon);
    const displayName = typeof row?.display_name === "string" ? row.display_name : "";
    if (Number.isNaN(lat) || Number.isNaN(lng) || !displayName) continue;
    const name = typeof row?.name === "string" && row.name ? row.name : displayName.split(",")[0];
    results.push({ name, lat, lng, displayName });
  }
  return results;
}

// India, west,north,east,south. A preference and not a fence: Nominatim ranks
// places inside it first ("Salem" is Tamil Nadu's, not Oregon's) and still finds
// London when nothing inside matches.
const INDIA_VIEWBOX = "68,37.5,97.5,6";

// Policy: at most 1 request a second, and no repeating a query already answered.
const MIN_GAP_MS = 1000;
const GIVE_UP_MS = 10_000;
let lastSent = 0;
const answered = new Map<string, GeocodeResult[]>();

/** Forget the session's answers and pacing (tests). */
export function resetGeocode(): void {
  lastSent = 0;
  answered.clear();
}

/**
 * Search a place by free text. [] means the service answered and knows no such
 * place; a failure THROWS, with a message fit to show. Call it only when a
 * person asks for a search: the policy forbids search-as-you-type outright.
 */
export async function geocode(query: string, signal?: AbortSignal): Promise<GeocodeResult[]> {
  const q = query.trim();
  if (!q) return [];
  const key = q.toLowerCase();
  const known = answered.get(key);
  if (known) return known;

  // Taken only when sending, so a search dropped while it waits costs no turn.
  for (;;) {
    if (signal?.aborted) throw new Error("Search dropped.");
    const since = Date.now() - lastSent;
    if (since < 0 || since >= MIN_GAP_MS) break; // < 0: the clock was set back
    await new Promise((r) => setTimeout(r, MIN_GAP_MS - since));
  }
  lastSent = Date.now();

  const url =
    `${NOMINATIM_URL}?q=${encodeURIComponent(q)}&format=jsonv2&limit=5` +
    `&viewbox=${encodeURIComponent(INDIA_VIEWBOX)}`;
  const stop = new AbortController();
  const drop = () => stop.abort();
  signal?.addEventListener("abort", drop);
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    stop.abort();
  }, GIVE_UP_MS);
  let body: unknown;
  try {
    const res = await fetch(url, {
      headers: { "Accept-Language": "en", "User-Agent": "Trailward/0.1 (trek map)" },
      signal: stop.signal,
    });
    body = res.ok ? await res.json().catch(() => null) : null;
  } catch {
    if (!late) throw new Error("Couldn't reach place search — check your connection.");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", drop);
  }
  if (!Array.isArray(body)) {
    throw new Error("Place search isn't answering right now — try again in a minute.");
  }
  const results = parseGeocode(body);
  answered.set(key, results);
  return results;
}
