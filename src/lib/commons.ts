/**
 * Wikimedia Commons, the rules both callers share: the photo looked up live
 * when a pin opens (spec 19) and the ones baked by the pipeline (spec 11).
 * Pure; the callers do the fetching.
 */
import { withoutEmail } from "./credit";
import { distanceFrom } from "./distance";
import type { TrekImage } from "./trek";

/**
 * How far away a "nearby" photo may be geotagged. Half of all pins have another
 * pin within 1.3 km and 79% have one within 2 km, the old limit, so at 2 km a
 * photo was as likely to be of the next hill. Within 1 km it is 28%. Of 60
 * random pins, 5 had any file within 1 km and 6 within 2 km, so the tighter
 * limit costs little (measured 2026-12-24, spec 19).
 */
export const NEARBY_PHOTO_M = 1000;

// More than one, because the nearest files are often not usable photos.
const CANDIDATES = 20;

/** The live lookup: files geotagged near a point, with credit and position. */
export function commonsPhotoUrl(lat: number, lng: number): string {
  return (
    `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*` +
    // Namespace 6 is files. The default, 0, is gallery pages: always no photo.
    `&generator=geosearch&ggsnamespace=6&ggscoord=${lat}|${lng}` +
    `&ggsradius=${NEARBY_PHOTO_M}&ggslimit=${CANDIDATES}` +
    `&prop=imageinfo|coordinates&colimit=${CANDIDATES}&iiprop=url|mime|extmetadata` +
    `&iiextmetadatafilter=Artist|LicenseShortName|Categories&iiurlwidth=800`
  );
}

/**
 * MediaWiki reports failure as HTTP 200 with an `error` object. Read as an
 * answer it says "nothing here", which is not what happened. `busy` errors are
 * worth asking again.
 */
export function wikiError(json: unknown): { code: string; busy: boolean } | undefined {
  const error = (json as { error?: { code?: unknown } } | null)?.error;
  if (!error) return undefined;
  const code = String(error.code ?? "unknown");
  return { code, busy: /too-busy|maxlag|ratelimited|readonly/.test(code) };
}

/** A Commons HTML field ("Artist", …) as plain text. */
export function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// PNG, SVG, TIFF and GIF on Commons are mostly maps, diagrams and scans.
const PHOTO_MIME = new Set(["image/jpeg", "image/webp"]);
const DRAWN_TITLE = /\b(maps?|diagram|floor plan|logo)\b/i;
// "Maps of", not "maps": "Pages with maps" is a tracking category on photos.
const DRAWN_CATEGORY = /\b(maps|diagrams|plans|logos) of\b/i;
// Geotagged by the point on the ground below, so they turn up beside any hill.
const ORBIT_TITLE = /^File:(ISS|STS)-?\d+-/;
const ORBIT_CATEGORY = /\bPD NASA\b|Crew Earth Observations|satellite pictures|Landsat|Sentinel-2/i;

/** A photograph taken on the ground, as far as Commons' own labels can say. */
export function isPhoto(title: string, mime: unknown, categories = ""): boolean {
  return (
    typeof mime === "string" &&
    PHOTO_MIME.has(mime) &&
    !DRAWN_TITLE.test(title) &&
    !DRAWN_CATEGORY.test(categories) &&
    !ORBIT_TITLE.test(title) &&
    !ORBIT_CATEGORY.test(categories)
  );
}

export interface CommonsPage {
  title?: string;
  coordinates?: { lat?: number; lon?: number }[];
  imageinfo?: {
    url?: string;
    thumburl?: string;
    descriptionurl?: string;
    mime?: string;
    extmetadata?: Record<string, { value?: unknown } | undefined>;
  }[];
}

/** One `extmetadata` field as plain text, "" when absent. */
export function metaText(page: CommonsPage, field: string): string {
  const value = page.imageinfo?.[0]?.extmetadata?.[field]?.value;
  return typeof value === "string" ? plainText(value) : "";
}

// Some iNaturalist imports leave this template in the author field, after the
// author's own paragraph. Matched whole: any other shape is not cut.
const DEPICTED_PLACE =
  /(<\/p>)\s*Depicted place:[^<]*\(<span class="plainlinks[^>]*><a [^>]*geohack\.toolforge\.org[^>]*>(?:(?!<\/a>)[^])*<\/a><\/span>\)\s*$/;
// Longer is a message to reusers, not a name (one baked credit is 400 characters).
const LONGEST_NAME = 120;

/** Who to credit: the author alone, or where the author is named when unclear. */
export function authorText(page: CommonsPage): string {
  const raw = page.imageinfo?.[0]?.extmetadata?.Artist?.value;
  if (typeof raw !== "string" || !raw) return "";
  const name = withoutEmail(plainText(raw.replace(DEPICTED_PLACE, "$1")));
  return name && name.length <= LONGEST_NAME && !name.includes("Depicted place:")
    ? name
    : "the author named on the file page";
}

/** A geotag is rarely good to better than this, so no finer figure is shown. */
function awayText(metres: number): string {
  if (metres < 50) return "within 50 m";
  return `about ${Math.round(metres / 10) * 10} m away`;
}

/**
 * The nearest usable photo in a `commonsPhotoUrl` reply, or undefined. The
 * reply is in no order (its `index` is not a distance rank either), so distance
 * comes from each file's coordinates. The caption says the photo is nearby and
 * how far, because nothing here shows that it is of the summit.
 */
export function parseNearbyPhoto(json: unknown, lat: number, lng: number): TrekImage | undefined {
  const pages = (json as { query?: { pages?: Record<string, CommonsPage> } } | null)?.query?.pages;
  const here = { id: "", name: "", lat, lng };
  let best: { metres: number; image: TrekImage } | undefined;
  for (const page of Object.values(pages ?? {})) {
    const info = page.imageinfo?.[0];
    const at = page.coordinates?.[0];
    const url = info?.thumburl ?? info?.url;
    const licence = metaText(page, "LicenseShortName");
    if (!page.title || !url || !licence) continue;
    if (typeof at?.lat !== "number" || typeof at.lon !== "number") continue;
    if (!isPhoto(page.title, info?.mime, metaText(page, "Categories"))) continue;
    const metres = distanceFrom(here, { lat: at.lat, lng: at.lon }) * 1000;
    if (metres > NEARBY_PHOTO_M || (best && metres >= best.metres)) continue;
    const title = page.title.replace(/^File:/, "").replace(/\.\w+$/, "");
    const artist = authorText(page);
    const credit = `“${title}”${artist ? ` by ${artist}` : ""}, ${licence}`;
    const source = `Wikimedia Commons${info?.descriptionurl ? ` ${info.descriptionurl}` : ""}`;
    best = {
      metres,
      image: {
        url,
        attribution:
          `Nearby photo, not necessarily of this summit. ` +
          `Geotagged ${awayText(metres)}: ${credit} — ${source}`,
      },
    };
  }
  return best?.image;
}
