/**
 * Build-time HTTP helpers (spec 02). Every outbound request goes through here so
 * we can enforce one policy: a descriptive User-Agent, a host allowlist, gentle
 * per-host rate limiting, and bounded retries with backoff. Tests cover the
 * pure allowlist; the fetch wrappers are exercised by the live pipeline only.
 */
import { request } from "undici";

const USER_AGENT =
  "TrailwardBot/0.1 (+https://github.com/vivekanandba/trailward; trek data pipeline)";

// Allowlist: only these hosts may be fetched. AllTrails and Google Maps/Places
// are deliberately absent — scraping them violates their ToS (spec 02).
export const ALLOWED_HOSTS = new Set<string>([
  "overpass-api.de",
  "overpass.kumi.systems", // Overpass mirror — failover when the main endpoint 429/504s
  "api.open-meteo.com",
  "archive-api.open-meteo.com", // historical rainfall → best-season guidance (spec 20)
  "api.opentopodata.org", // elevation failover when Open-Meteo throttles (spec 11)
  "router.project-osrm.org",
  "en.wikipedia.org",
  "commons.wikimedia.org",
  "upload.wikimedia.org",
  "nominatim.openstreetmap.org", // reverse geocode: nearest town for a discovery peak
  "elevation-tiles-prod.s3.amazonaws.com", // AWS Terrarium DEM tiles (no key) for terrain scoring
  "esa-worldcover.s3.eu-central-1.amazonaws.com", // ESA WorldCover 10 m land cover COGs (spec 26)
  "www.wikidata.org", // Wikidata's own API: items near a suggested name's pin (spec 47)
  "query.wikidata.org", // SPARQL: Wikidata mountains in India (spec 31, CC0)
  "query.wikidata.org", // Wikidata SPARQL: cross-match listed summits by GeoNames ID (P1566)
]);

export function isAllowedHost(url: string): boolean {
  try {
    return ALLOWED_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Throw a clear error for a disallowed host so a bad source URL fails loudly. */
export function assertAllowedHost(url: string): void {
  if (!isAllowedHost(url)) {
    throw new Error(`[http] host not allowed (off the allowlist): ${url}`);
  }
}

// Track the last request time per host to keep to <=1 req/s/host.
const lastHit = new Map<string, number>();
const MIN_GAP_MS = 1000;

// Per-attempt network timeout so a stalled endpoint fails fast instead of
// hanging on undici's multi-minute defaults.
const REQUEST_TIMEOUT_MS = 15_000;

/** The start of a body on one line, so an error can say what the host said. */
function excerpt(body: string): string {
  // Tags out: an XHTML error page opens with 200+ characters of doctype.
  const text = body
    .replace(/<(style|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

/**
 * A host that answered, but not with what was asked for: a 5xx, or a 2xx whose
 * body is not JSON. Named with the status and what it said, because "Unexpected
 * token '<'" hid which host was refusing and why (spec 31).
 */
export class UpstreamError extends Error {
  constructor(
    readonly url: string,
    readonly status: number,
    what: string,
    body: string,
  ) {
    const said = excerpt(body);
    super(`HTTP ${status}${what} for ${url}${said ? `: ${said}` : ""}`);
    this.name = "UpstreamError";
  }
}

/** A failure that must not be retried (e.g. a 4xx that won't change on retry). */
class NonRetryableError extends Error {}

/** A 429: retryable, but often only after a long wait (per-minute windows). */
class RateLimitError extends Error {}

// Open-Meteo enforces a *per-minute* weighted limit, so a half-second backoff is
// useless there — the caller opts into waiting the window out. It is NOT the
// default: Overpass also 429s under load, but it has mirror failover and
// recovers quickly, and a 65 s sleep per attempt there turns a 140-summit build
// into hours.
export const RATE_LIMIT_BACKOFF_MS = 65_000;

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function throttle(host: string, gapMs = MIN_GAP_MS): Promise<void> {
  const now = Date.now();
  const last = lastHit.get(host) ?? 0;
  const wait = last + gapMs - now;
  if (wait > 0) await sleep(wait);
  lastHit.set(host, Date.now());
}

interface GetOptions {
  method?: "GET" | "POST";
  body?: string;
  headers?: Record<string, string>;
  retries?: number;
  /** Per-attempt network timeout override (ms). Defaults to REQUEST_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Per-host min gap between requests (ms). Defaults to MIN_GAP_MS (1 req/s);
   *  set lower for high-throughput endpoints like S3 static tiles. */
  throttleMs?: number;
  /** Wait out a whole rate-limit window (~65 s) on a 429 instead of the normal
   *  short backoff. Only for endpoints with per-minute quotas (Open-Meteo). */
  waitOutRateLimit?: boolean;
}

/** Fetch a 2xx answer, enforcing the allowlist, rate limit, and retries. */
async function fetchAnswer(
  url: string,
  opts: GetOptions,
): Promise<{ status: number; body: string }> {
  assertAllowedHost(url);
  const host = new URL(url).hostname;
  const retries = opts.retries ?? 2;

  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    await throttle(host, opts.throttleMs);
    try {
      const timeout = opts.timeoutMs ?? REQUEST_TIMEOUT_MS;
      const res = await request(url, {
        method: opts.method ?? "GET",
        body: opts.body,
        headers: { "user-agent": USER_AGENT, ...opts.headers },
        // Bound each attempt so one stalled host can't hang the whole build.
        headersTimeout: timeout,
        bodyTimeout: timeout,
      });
      // request() does not follow redirects, so a 3xx body is just a stub —
      // returning it would feed garbage to JSON.parse. 3xx and 4xx won't change
      // on retry (fail fast); only 5xx falls through to the retry path. A 429 is
      // the exception: it clears once the rate-limit window rolls over.
      if (res.statusCode === 429) {
        await res.body.dump();
        throw new RateLimitError(`HTTP 429 (rate limited) for ${url}`);
      }
      if (res.statusCode >= 300 && res.statusCode < 500) {
        throw new NonRetryableError(`HTTP ${res.statusCode} for ${url}`);
      }
      const body = await res.body.text();
      if (res.statusCode >= 500) throw new UpstreamError(url, res.statusCode, "", body);
      return { status: res.statusCode, body };
    } catch (err) {
      lastErr = err;
      if (err instanceof NonRetryableError) break;
      if (attempt < retries) {
        const long = err instanceof RateLimitError && opts.waitOutRateLimit;
        await sleep(long ? RATE_LIMIT_BACKOFF_MS : 500 * (attempt + 1));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`fetch failed: ${url}`);
}

/** Fetch a URL's text. */
export async function fetchText(url: string, opts: GetOptions = {}): Promise<string> {
  return (await fetchAnswer(url, opts)).body;
}

/**
 * Fetch and JSON-parse a URL. A 2xx body that is not JSON is the host's error
 * page (Overpass answers 2xx with XML when busy), so it is named as one. Not
 * retried here: trails.ts asks per peak, and an outage would triple each miss.
 */
export async function fetchJson<T = unknown>(url: string, opts: GetOptions = {}): Promise<T> {
  const { status, body } = await fetchAnswer(url, opts);
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new UpstreamError(url, status, " but the body is not JSON", body);
  }
}

/**
 * Fetch a URL's raw bytes (e.g. a DEM PNG tile), enforcing the allowlist, rate
 * limit, and retries. Use the direct (virtual-host) endpoint for a host so no
 * redirect is needed — undici's plain request() doesn't follow them. Returns
 * null on a 404 so a missing tile (ocean, out of coverage) degrades to "no
 * elevation" rather than aborting.
 */
export async function fetchBuffer(url: string, opts: GetOptions = {}): Promise<Buffer | null> {
  assertAllowedHost(url);
  const host = new URL(url).hostname;
  const retries = opts.retries ?? 2;

  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    await throttle(host, opts.throttleMs);
    try {
      const timeout = opts.timeoutMs ?? REQUEST_TIMEOUT_MS;
      const res = await request(url, {
        method: "GET",
        headers: { "user-agent": USER_AGENT, ...opts.headers },
        headersTimeout: timeout,
        bodyTimeout: timeout,
      });
      if (res.statusCode === 404) {
        await res.body.dump();
        return null;
      }
      if (res.statusCode >= 300 && res.statusCode < 500) {
        throw new NonRetryableError(`HTTP ${res.statusCode} for ${url}`);
      }
      if (res.statusCode >= 500) throw new Error(`HTTP ${res.statusCode} for ${url}`);
      return Buffer.from(await res.body.arrayBuffer());
    } catch (err) {
      lastErr = err;
      if (err instanceof NonRetryableError) break;
      if (attempt < retries) await sleep(500 * (attempt + 1));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`fetch failed: ${url}`);
}
