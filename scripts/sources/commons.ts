/**
 * Wikimedia Commons nearby photo (spec 11 enrichment). Commons hosts only
 * freely-licensed media, so any geotagged file near a peak is safe to show with
 * attribution — the best free source of pictures for otherwise-undocumented
 * places. parse* are pure; fetchNearbyPhoto is the best-effort network wrapper.
 */
import { authorText, isPhoto, metaText, wikiError, type CommonsPage } from "../../src/lib/commons";
import type { TrekImage } from "../../src/lib/trek";
import { fetchJson, sleep } from "./http";

interface GeoSearchResponse {
  query?: { geosearch?: unknown };
}

/** Pure parser: Commons geosearch JSON → file titles ("File:…"), nearest first. */
export function parseCommonsFiles(json: unknown): string[] {
  const arr = (json as GeoSearchResponse)?.query?.geosearch;
  if (!Array.isArray(arr)) return [];
  return (arr as { title?: unknown }[])
    .map((r) => r.title)
    .filter((t): t is string => typeof t === "string" && t.startsWith("File:"));
}

interface ImageInfoResponse {
  query?: { pages?: Record<string, unknown> | unknown[] };
}

function imageFromPage(page: CommonsPage): TrekImage | undefined {
  const info = page.imageinfo?.[0];
  const src = (typeof info?.thumburl === "string" && info.thumburl) || info?.url;
  if (typeof src !== "string") return undefined;
  const page_ = typeof info?.descriptionurl === "string" ? info.descriptionurl : undefined;
  const who = [authorText(page), metaText(page, "LicenseShortName")].filter(Boolean).join(", ");
  const credit = `${who ? `${who} — ` : ""}Wikimedia Commons${page_ ? ` ${page_}` : ""}`;
  return { url: src, attribution: credit.trim() };
}

/**
 * Pure parser: Commons imageinfo JSON → a TrekImage per photograph; maps, scans
 * and views from orbit are dropped. imageinfo answers in page-id order, so pass
 * the geosearch titles as `nearestFirst` to get the nearest first.
 */
export function parseCommonsImages(json: unknown, nearestFirst: string[] = []): TrekImage[] {
  const pages = (json as ImageInfoResponse)?.query?.pages;
  const list = pages ? (Array.isArray(pages) ? pages : Object.values(pages)) : [];
  const rank = (p: CommonsPage) => nearestFirst.indexOf(p.title ?? "");
  return (list as CommonsPage[])
    .filter((p) => isPhoto(p.title ?? "", p.imageinfo?.[0]?.mime, metaText(p, "Categories")))
    .sort((a, b) => rank(a) - rank(b))
    .map(imageFromPage)
    .filter((i): i is TrekImage => i !== undefined);
}

/** Pure parser: Commons imageinfo JSON → the first TrekImage, or undefined. */
export function parseCommonsImageInfo(json: unknown): TrekImage | undefined {
  return parseCommonsImages(json)[0];
}

// Commons answered "search is too busy" to about 4 in 10 requests on 2026-12-24.
const ATTEMPTS = 3;
const BUSY_WAIT_MS = 2000;

/** Ask Commons, reading the error it sends with HTTP 200 (spec 31). */
async function askCommons(url: string, wait: (ms: number) => Promise<void>): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    const reply = await fetchJson(url);
    const error = wikiError(reply);
    if (!error) return reply;
    if (!error.busy || attempt === ATTEMPTS) throw new Error(`Commons said ${error.code}`);
    await wait(BUSY_WAIT_MS * attempt);
  }
}

/**
 * Up to `limit` nearby CC-licensed Commons photos (a gallery). Two calls:
 * geosearch (nearest files), then ONE multi-title imageinfo. A failure
 * is reported and returns none, so one lookup cannot lose a region (spec 31).
 */
export async function fetchNearbyPhotos(
  lat: number,
  lng: number,
  radiusM = 3000,
  limit = 3,
  wait = sleep,
): Promise<TrekImage[]> {
  try {
    const coord = encodeURIComponent(`${lat}|${lng}`);
    const geo =
      `https://commons.wikimedia.org/w/api.php?action=query&list=geosearch` +
      `&gsnamespace=6&gscoord=${coord}&gsradius=${radiusM}&gslimit=20&format=json`;
    // All of them, not the first `limit`: the nearest may not be photographs.
    const titles = parseCommonsFiles(await askCommons(geo, wait));
    if (titles.length === 0) return [];
    const info =
      `https://commons.wikimedia.org/w/api.php?action=query&prop=imageinfo` +
      `&iiprop=url|mime|extmetadata&iiurlwidth=800&titles=${encodeURIComponent(titles.join("|"))}&format=json`;
    return parseCommonsImages(await askCommons(info, wait), titles).slice(0, limit);
  } catch (err) {
    console.warn(`[commons] photo lookup at ${lat}, ${lng} failed: ${(err as Error).message}`);
    return [];
  }
}

/** A single nearby Commons photo (back-compat), or undefined. */
export async function fetchNearbyPhoto(
  lat: number,
  lng: number,
  radiusM = 3000,
): Promise<TrekImage | undefined> {
  return (await fetchNearbyPhotos(lat, lng, radiusM, 1))[0];
}
