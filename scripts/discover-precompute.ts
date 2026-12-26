/**
 * discover-precompute — topography-aware discovery for the preset regions
 * (spec 11), incl. Bengaluru where ranked peaks supplement the curated treks
 * and reach out to 500 km. For each region it pulls OSM peaks, samples a DEM
 * rosette around each, computes terrain + obscurity, scores/ranks, estimates a
 * difficulty, and enriches the top peaks with a Commons photo, a nearby-article
 * summary, and the nearest town. It also attaches terrain to the curated treks.
 *
 * Design mirrors build-data: `precomputeRegion` is the testable core (inject
 * fetchers, no network); the CLI shell wires the real sources and writes.
 * A region whose essential fetch fails is skipped — its prior records are left
 * intact, never silently emptied; enrichment is best-effort per peak.
 *
 * `--curated` recomputes no region: it re-derives the curated treks' terrain
 * and the overlap between the tiers from committed data, for a change to the
 * curated seed (spec 48).
 */
import { CARRYOVER_KM, DISCOVERY_CARRIED } from "./lib/carryover";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import type { Origin, Trek, TrekImage } from "../src/lib/trek";
import { DEFAULT_ORIGIN, validateDataset } from "../src/lib/trek";
import { rosetteRing, computeTerrain, estimateDifficulty, type LatLng } from "../src/lib/terrain";
import { scoreDiscovery } from "../src/lib/discoveryScore";
import { distanceFrom } from "../src/lib/distance";
import type { ParsedPeak } from "../src/lib/overpass";
import { PRESET_ORIGINS } from "../src/lib/cities";
import { fetchPeaks, fetchTourismPoints, type Patience } from "./sources/overpass";
import { CURATED_SAME_AS } from "./seed/bangalore";
import { manualPeaksNear } from "./seed/manual-peaks";
import { geonamesSummitsAll, type GeonamesSummit } from "./sources/geonames";
import { extraSummitsAll } from "./sources/extrasummits";
import { detectedSummitsAll, humanNames } from "./sources/detected";
import type { DetectedSummit } from "./build-detect";
import { fetchTrailAndPois } from "./sources/trails";
import { fetchElevations } from "./sources/elevation";
import { fetchNearestArticle } from "./sources/geosearch";
import { fetchWiki } from "./sources/wiki";
import { fetchNearbyPhotos } from "./sources/commons";
import { fetchNearestTown } from "./sources/reverse";

/** Enrichment for one peak — all optional, all best-effort. */
export interface PeakEnrichment {
  image?: TrekImage;
  gallery?: TrekImage[];
  highlights?: string;
  nearestTown?: string;
}

export interface DiscoverFetchers {
  peaks(origin: Origin, radiusKm: number): Promise<ParsedPeak[]>;
  /** Optional hand-added peaks absent from OSM (spec 12), merged as candidates. */
  manualPeaks?(origin: Origin, radiusKm: number): ParsedPeak[];
  /** Index-aligned elevations for the sample points (rosette grid). */
  elevations(points: LatLng[]): Promise<(number | undefined)[]>;
  /** Optional tourism POIs for the amenity-density obscurity signal. */
  tourismPoints?(origin: Origin, radiusKm: number): Promise<LatLng[]>;
  /** Optional photo/summary/town enrichment for the top-ranked peaks. */
  enrich?(peak: { lat: number; lng: number }): Promise<PeakEnrichment>;
  /** Optional nearest-trail + trailhead-POIs lookup for the very top peaks (spec 14/15). */
  trailAndPois?(peak: { lat: number; lng: number }): Promise<{
    trail?: Trek["trail"];
    pois?: Trek["pois"];
    hillFeatures?: Trek["hillFeatures"];
  }>;
}

// A manual peak this close to an OSM candidate is the same summit — drop the OSM
// duplicate so the manual entry (with its note/source) wins.
const MANUAL_DEDUP_KM = 0.2;

/** Merge manual peaks ahead of OSM peaks, dropping OSM peaks that duplicate one. */
export function mergeManualPeaks(manual: ParsedPeak[], osm: ParsedPeak[]): ParsedPeak[] {
  const deduped = osm.filter((o) => !manual.some((m) => distanceFrom(m, o) <= MANUAL_DEDUP_KM));
  return [...manual, ...deduped];
}

/** Per-region knobs (spec 11). We DEM-score every candidate (no elevation
 *  pre-filter) and KEEP THEM ALL — the UI filters (radius/difficulty/type/
 *  elevation) do the narrowing, not a server-side top-N. `maxCandidates` is only
 *  a high safety ceiling (warns if exceeded); `enrichLimit` bounds the expensive
 *  photo/summary/town enrichment to the top-ranked, since it's several throttled
 *  network calls per peak (the long tail still ships terrain + score). */
export interface RegionConfig {
  radiusKm: number;
  maxCandidates: number; // safety ceiling on DEM-scored candidates (warns if exceeded)
  enrichLimit: number; // enrich this many (top by score) with photo/summary/town
  trailLimit: number; // fetch a nearest trail for this many (top by score) — extra calls each
}

const ROSETTE_RADIUS_M = 450;
const SAMPLES_PER_CANDIDATE = 9; // center + 8 ring
const AMENITY_RADIUS_KM = 1;

export function configFor(origin: Origin): RegionConfig {
  return origin.id === DEFAULT_ORIGIN.id
    ? { radiusKm: 500, maxCandidates: 20000, enrichLimit: 150, trailLimit: 40 } // home: widest net
    : { radiusKm: 150, maxCandidates: 20000, enrichLimit: 60, trailLimit: 20 };
}

const round = (x: number, dp = 0): number => {
  const f = 10 ** dp;
  return Math.round(x * f) / f;
};

// A discovery peak this close to a curated trek is almost certainly the same
// summit; drop it so Bangalore's famous curated hills aren't duplicated as
// "unverified" pins on top of themselves.
// 0.7 km while curated points were rough; now that they sit on the summit,
// 0.4 km (as for detected pins) keeps a separate neighbouring hill (spec 48).
const CURATED_DEDUP_KM = 0.4;

/**
 * Drop discovery peaks that coincide with an already-curated trek, and those a
 * person reviewed as the same hill (`sameAs`, by curated id) that their source
 * places further off. When the curated summit is unknown, distance proves
 * nothing: a neighbour may be the real top, so only reviewed twins go.
 */
export function dedupeAgainstCurated(
  discovery: Trek[],
  curated: Trek[],
  sameAs: Record<string, string[]> = CURATED_SAME_AS,
): Trek[] {
  const known = curated.filter((c) => !c.summitUnknown);
  const reviewed = new Set(curated.flatMap((c) => sameAs[c.id] ?? []));
  return discovery.filter(
    (d) => !reviewed.has(d.id) && !known.some((c) => distanceFrom(c, d) <= CURATED_DEDUP_KM),
  );
}

// Enrichment baked by the HAND-RUN tools (build:climate, build:gazetteer,
// build:hillfeatures) — this pipeline regenerates discovery records wholesale,
// so without carrying these over, every weekly cron run would silently wipe
// them until someone re-ran the hand tools.
// The list lives in lib/carryover.ts, shared with the drift guard (spec 10).
const PRESERVED_FIELDS = DISCOVERY_CARRIED;

/**
 * Copy hand-baked enrichment from the previous dataset onto freshly
 * regenerated records with the same id. A field the new record already has
 * (e.g. hillFeatures fetched live this run) wins over the preserved value.
 */
export function preserveEnrichment(next: Trek[], previous: Trek[]): Trek[] {
  const prevById = new Map(previous.map((t) => [t.id, t]));
  return next.map((t) => {
    const prev = prevById.get(t.id);
    if (!prev) return t;
    const out = { ...t };
    for (const f of PRESERVED_FIELDS) {
      if (out[f] === undefined && prev[f] !== undefined) {
        // Type-safe per-field copy: same key on both sides.
        (out as Record<string, unknown>)[f] = prev[f];
      }
    }
    return out;
  });
}

// Detected-pin ids encode the NMS-winning DEM pixel, so a rescan with changed
// parameters regenerates every id (spec 27: 0/28,092 survived the all-India
// rescan) and id-keyed preservation carries nothing.

/**
 * Coordinate-based fallback for `preserveEnrichment` after a rescan: for each
 * next record still missing preserved fields, adopt them from the nearest
 * previous record within CARRYOVER_KM. Run id-keyed preservation FIRST; this
 * only fills what it left undefined. Pure, tested.
 */
export function preserveEnrichmentByLocation(next: Trek[], previous: Trek[]): Trek[] {
  const cell = 0.002; // ~220 m buckets: CARRYOVER_KM always inside the 3×3 block
  const grid = new Map<string, Trek[]>();
  for (const p of previous) {
    const key = `${Math.floor(p.lat / cell)}:${Math.floor(p.lng / cell)}`;
    (grid.get(key) ?? grid.set(key, []).get(key)!).push(p);
  }
  return next.map((t) => {
    if (PRESERVED_FIELDS.every((f) => t[f] !== undefined)) return t;
    const bx = Math.floor(t.lat / cell);
    const by = Math.floor(t.lng / cell);
    let nearest: Trek | undefined;
    let nearestKm = CARRYOVER_KM;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const p of grid.get(`${bx + dx}:${by + dy}`) ?? []) {
          const km = distanceFrom(p, t);
          if (km <= nearestKm) {
            nearest = p;
            nearestKm = km;
          }
        }
      }
    }
    if (!nearest) return t;
    const out = { ...t };
    for (const f of PRESERVED_FIELDS) {
      if (out[f] === undefined && nearest[f] !== undefined) {
        (out as Record<string, unknown>)[f] = nearest[f];
      }
    }
    return out;
  });
}

// A GeoNames summit this close to a peak we've already scored (OSM/manual) is the
// same hill — drop it so we don't double-pin. Coarser than MANUAL_DEDUP so minor
// coordinate disagreement between sources still collapses to one pin.
const LISTED_DEDUP_KM = 0.25;
const CELL_DEG = 0.005; // ~550 m grid: a 250 m radius always lands in the 3×3 block

const cellKey = (lat: number, lng: number): string =>
  `${Math.floor(lat / CELL_DEG)}:${Math.floor(lng / CELL_DEG)}`;

/**
 * Turn GeoNames summits into discovery treks. When `build:geonames` has
 * DEM-scored them (spec 17) they carry relief/slope/prominence/score/difficulty
 * and rank alongside OSM peaks; otherwise they fall back to name + elevation
 * only. Drops any that duplicate an already-scored peak, and any duplicated
 * among themselves. Grid-bucketed so it stays fast over thousands of candidates.
 */
/** Grid-bucketed occupancy: O(1)-ish "is anything within `withinKm` of here?". */
export function makeOccupancy(withinKm = LISTED_DEDUP_KM): {
  occupy(lat: number, lng: number): void;
  nearOccupied(lat: number, lng: number): boolean;
} {
  const grid = new Map<string, { lat: number; lng: number }[]>();
  return {
    occupy(lat: number, lng: number): void {
      const k = cellKey(lat, lng);
      (grid.get(k) ?? grid.set(k, []).get(k)!).push({ lat, lng });
    },
    nearOccupied(lat: number, lng: number): boolean {
      const bx = Math.floor(lat / CELL_DEG);
      const by = Math.floor(lng / CELL_DEG);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const cell = grid.get(`${bx + dx}:${by + dy}`);
          if (
            cell?.some(
              (p) =>
                distanceFrom({ id: "c", name: "c", lat, lng }, { lat: p.lat, lng: p.lng }) <=
                withinKm,
            )
          )
            return true;
        }
      }
      return false;
    },
  };
}

/** GeoNames summits, plus extra-source summits (spec 31) that carry their own
 *  full pin id and provenance link instead of the gn- defaults. */
type ListableSummit = GeonamesSummit & { fullId?: string; sourceUrl?: string };

export function toListedTreks(summits: ListableSummit[], scored: Trek[]): Trek[] {
  const { occupy, nearOccupied } = makeOccupancy();
  for (const s of scored) occupy(s.lat, s.lng);

  const listed: Trek[] = [];
  for (const s of summits) {
    if (nearOccupied(s.lat, s.lng)) continue;
    occupy(s.lat, s.lng); // also dedupe listed against each other
    listed.push({
      id: s.fullId ?? `gn-${s.id}`,
      name: s.name,
      lat: s.lat,
      lng: s.lng,
      tier: "discovery",
      ...(s.elevationM !== undefined ? { elevationM: s.elevationM } : {}),
      // Tile-DEM terrain rank (spec 17), when build:geonames resolved it.
      ...(s.reliefM !== undefined ? { reliefM: s.reliefM } : {}),
      ...(s.prominenceProxyM !== undefined ? { prominenceProxyM: s.prominenceProxyM } : {}),
      ...(s.meanSlopeDeg !== undefined ? { meanSlopeDeg: s.meanSlopeDeg } : {}),
      ...(s.terrainConfidence !== undefined ? { terrainConfidence: s.terrainConfidence } : {}),
      ...(s.discoveryScore !== undefined ? { discoveryScore: s.discoveryScore } : {}),
      ...(s.estimatedDifficulty ? { estimatedDifficulty: s.estimatedDifficulty } : {}),
      ...(s.image ? { image: s.image } : {}), // Wikidata P18 photo (spec 18), when present
      ...(s.altNames && s.altNames.length > 0 ? { altNames: s.altNames } : {}), // spec 25
      sources: [s.sourceUrl ?? `https://www.geonames.org/${s.id}`],
      verified: false,
    });
  }
  return listed;
}

// Build the flat [center, ring×8] sample list for a set of points.
function rosetteSamples(points: { lat: number; lng: number }[]): LatLng[] {
  const out: LatLng[] = [];
  for (const p of points) {
    out.push({ lat: p.lat, lng: p.lng });
    out.push(...rosetteRing({ lat: p.lat, lng: p.lng }, ROSETTE_RADIUS_M));
  }
  return out;
}

/**
 * Build ranked, scored, enriched discovery-tier treks for one region. Pure
 * aside from the injected fetchers, so it unit-tests with fakes. Throws only if
 * an essential fetcher throws (the caller decides whether to skip the region).
 */
export async function precomputeRegion(
  origin: Origin,
  fetchers: DiscoverFetchers,
  config: RegionConfig,
): Promise<Trek[]> {
  const osmPeaks = await fetchers.peaks(origin, config.radiusKm);
  const manual = fetchers.manualPeaks?.(origin, config.radiusKm) ?? [];
  const peaks = mergeManualPeaks(manual, osmPeaks);
  if (peaks.length === 0) return [];

  // Score EVERY candidate — no elevation pre-filter (that culled the low
  // Eastern-Ghats hills). Only a high safety ceiling bounds pathological cases.
  if (peaks.length > config.maxCandidates) {
    console.warn(
      `[discover] ${origin.name}: ${peaks.length} candidates exceed the ${config.maxCandidates} ceiling; scoring the first ${config.maxCandidates}.`,
    );
  }
  const candidates = peaks.slice(0, config.maxCandidates);

  const samplePoints = rosetteSamples(candidates);
  const elevs = await fetchers.elevations(samplePoints);
  // Terrain is sliced per candidate by index, so a short/long elevation response
  // would silently misalign every downstream peak. Refuse rather than commit
  // corrupt terrain — the caller skips the region and keeps its prior records.
  if (elevs.length !== samplePoints.length) {
    throw new Error(
      `elevation count ${elevs.length} ≠ ${samplePoints.length} sample points; refusing misaligned terrain`,
    );
  }
  const tourism = (await fetchers.tourismPoints?.(origin, config.radiusKm)) ?? [];

  const results: Trek[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const base = i * SAMPLES_PER_CANDIDATE;
    const centerElev = elevs[base] ?? c.elevationM;
    const terrain = computeTerrain(
      centerElev,
      elevs.slice(base + 1, base + SAMPLES_PER_CANDIDATE),
      ROSETTE_RADIUS_M,
    );
    // Prefer the authoritative OSM prominence tag when present, else the proxy.
    const prominenceProxyM = c.notability.osmProminenceM ?? terrain.prominenceProxyM;

    const nearbyAmenityCount = tourism.filter(
      (p) => distanceFrom({ id: "c", name: "c", lat: c.lat, lng: c.lng }, p) <= AMENITY_RADIUS_KM,
    ).length;

    const { score } = scoreDiscovery(
      {
        reliefM: terrain.reliefM,
        prominenceProxyM,
        meanSlopeDeg: terrain.meanSlopeDeg,
        confidence: terrain.confidence,
      },
      {
        hasWikipediaTag: c.notability.hasWikipediaTag,
        hasWikidataTag: c.notability.hasWikidataTag,
        nearbyAmenityCount,
        wikiArticlesWithin1km: -1, // scored from OSM tags + amenity density only
      },
    );

    const osmId = c.id.replace(/^osm-/, "");
    results.push({
      // Region-free (spec 30): one summit, one record, however many origins
      // can reach it — the app filters by distance, not membership.
      id: c.id,
      name: c.notability.nameEn ?? c.name,
      lat: c.lat,
      lng: c.lng,
      tier: "discovery",
      elevationM: centerElev === undefined ? undefined : round(centerElev),
      reliefM: round(terrain.reliefM),
      prominenceProxyM: round(prominenceProxyM),
      meanSlopeDeg: round(terrain.meanSlopeDeg, 1),
      terrainConfidence: round(terrain.confidence, 2),
      discoveryScore: round(score, 3),
      estimatedDifficulty: estimateDifficulty(terrain),
      // Manual peaks (spec 12) carry their own source + note; OSM peaks link the node.
      ...(c.note ? { highlights: c.note } : {}),
      sources: [c.sourceUrl ?? `https://www.openstreetmap.org/node/${osmId}`],
      verified: false,
    });
  }

  results.sort(
    (a, b) =>
      (b.discoveryScore ?? 0) - (a.discoveryScore ?? 0) ||
      (b.elevationM ?? 0) - (a.elevationM ?? 0),
  );

  // Keep every scored peak — the UI filters do the capping (user's call).
  // Enrich the top `enrichLimit` (photo / nearby-article summary / nearest town)
  // — several network calls per peak, so spent on the best-ranked; the long tail
  // ships terrain + score. Manual peaks (spec 12) are always enriched regardless
  // of rank, since they're hand-picked and few.
  if (fetchers.enrich) {
    const top = results.slice(0, config.enrichLimit);
    const manuals = results.filter((t) => t.id.startsWith("manual-") && !top.includes(t));
    for (const t of [...top, ...manuals]) {
      const e = await fetchers.enrich({ lat: t.lat, lng: t.lng });
      if (e.image) t.image = e.image;
      if (e.gallery && e.gallery.length > 0) t.gallery = e.gallery;
      // Don't let enrichment clobber a manual peak's own note.
      if (e.highlights && !t.id.startsWith("manual-")) t.highlights = e.highlights;
      if (e.nearestTown) t.nearestTown = e.nearestTown;
    }
  }

  // Attach a nearest OSM trail + trailhead POIs to the very top peaks + manual
  // peaks (spec 14/15) — one combined Overpass call each, so kept to trailLimit.
  if (fetchers.trailAndPois) {
    const topTrail = results.slice(0, config.trailLimit);
    const manualsT = results.filter((t) => t.id.startsWith("manual-") && !topTrail.includes(t));
    for (const t of [...topTrail, ...manualsT]) {
      const { trail, pois, hillFeatures } = await fetchers.trailAndPois({
        lat: t.lat,
        lng: t.lng,
      });
      if (trail) t.trail = trail;
      if (pois && pois.length > 0) t.pois = pois;
      if (hillFeatures && hillFeatures.length > 0) t.hillFeatures = hillFeatures;
    }
  }

  return results;
}

// A detected summit near ANY named pin is that pin, seen by the DEM — drop it.
// Wider than LISTED_DEDUP because detection carries ~40 m pixel error on top of
// whatever coordinate error the named source has.
const DETECTED_DEDUP_KM = 0.4;

/**
 * Terrain-detected summits (spec 27) → discovery treks. Fully scored offline by
 * build-detect; flagged `detected` so the UI can say where they came from, and
 * sourced to an OpenTopoMap link so a user can eyeball the contours.
 */
export function toDetectedTreks(
  summits: DetectedSummit[],
  existing: Trek[],
  human: Record<string, { name: string; issue: number }> = humanNames(),
): Trek[] {
  const { occupy, nearOccupied } = makeOccupancy(DETECTED_DEDUP_KM);
  for (const t of existing) occupy(t.lat, t.lng);
  const out: Trek[] = [];
  for (const s of summits) {
    if (nearOccupied(s.lat, s.lng)) continue;
    occupy(s.lat, s.lng);
    // A community-supplied name (spec 29) outranks whatever the summit file
    // carries, so cron regenerations can never lose it.
    const h = human[s.id];
    out.push({
      id: s.id,
      name: h?.name ?? s.name,
      lat: s.lat,
      lng: s.lng,
      tier: "discovery",
      detected: true,
      elevationM: s.elevationM,
      reliefM: s.reliefM,
      prominenceProxyM: s.prominenceProxyM,
      meanSlopeDeg: s.meanSlopeDeg,
      terrainConfidence: s.terrainConfidence,
      discoveryScore: s.discoveryScore,
      ...(s.estimatedDifficulty ? { estimatedDifficulty: s.estimatedDifficulty } : {}),
      ...(h
        ? { highlights: `Named by the community via issue #${h.issue}.` }
        : s.inferredFrom
          ? { highlights: s.inferredFrom } // name provenance (spec 28)
          : {}),
      sources: [`https://opentopomap.org/#map=15/${s.lat}/${s.lng}`],
      verified: false,
    });
  }
  return out;
}

/** Terrain sampled somewhere other than the summit is not the hill's (spec 48). */
function withoutTerrain(t: Trek): Trek {
  if (!t.summitUnknown) return t;
  const copy = { ...t };
  delete copy.reliefM;
  delete copy.prominenceProxyM;
  delete copy.meanSlopeDeg;
  delete copy.terrainConfidence;
  return copy;
}

/**
 * Attach DEM terrain (relief/slope/prominence) to already-curated treks so the
 * known peaks are described in the same objective terms as the discovered ones.
 * Does NOT touch their difficulty/score — they keep their verified curation.
 * Best-effort: on any elevation failure the curated treks are returned unchanged.
 */
export async function enrichCuratedTerrain(
  curated: Trek[],
  elevations: DiscoverFetchers["elevations"],
): Promise<Trek[]> {
  const known = curated.filter((t) => !t.summitUnknown);
  if (known.length === 0) return curated.map(withoutTerrain);
  const samplePoints = rosetteSamples(known);
  const elevs = await elevations(samplePoints);
  if (elevs.length !== samplePoints.length) return curated;
  return curated.map((t) => {
    if (t.summitUnknown) return withoutTerrain(t);
    const base = known.indexOf(t) * SAMPLES_PER_CANDIDATE;
    const centerElev = elevs[base] ?? t.elevationM;
    const terrain = computeTerrain(
      centerElev,
      elevs.slice(base + 1, base + SAMPLES_PER_CANDIDATE),
      ROSETTE_RADIUS_M,
    );
    if (terrain.reliefM <= 0) return t; // DEM couldn't resolve it — leave as-is
    return {
      ...t,
      reliefM: round(terrain.reliefM),
      prominenceProxyM: round(terrain.prominenceProxyM),
      meanSlopeDeg: round(terrain.meanSlopeDeg, 1),
      terrainConfidence: round(terrain.confidence, 2),
    };
  });
}

/**
 * Lay the tiers over each other: curated, then OSM/manual peaks, then listed
 * summits (GeoNames + extra), then terrain-detected ones, each deduped against
 * everything already placed (spec 30/31) and all of them against the curated
 * hills (spec 48) — OSM records kept from an earlier run included, since a
 * curated point may have moved onto them. Hand-baked enrichment then carries
 * from the previous dataset by id, then by coordinate for pins whose ids a
 * rescan regenerated (spec 27) and curated hills that replaced a twin.
 */
export function assembleDataset(parts: {
  curated: Trek[];
  osm: Trek[];
  listed: ListableSummit[];
  detected: DetectedSummit[];
  existing: Trek[];
  human?: Record<string, { name: string; issue: number }>;
  sameAs?: Record<string, string[]>;
}): Trek[] {
  const { curated, sameAs = CURATED_SAME_AS } = parts;
  const scored = [...curated, ...dedupeAgainstCurated(parts.osm, curated, sameAs)];
  const listed = dedupeAgainstCurated(toListedTreks(parts.listed, scored), curated, sameAs);
  console.log(`[discover] +${listed.length} listed summits (GeoNames + extra, nationwide).`);
  const detected = toDetectedTreks(parts.detected, [...scored, ...listed], parts.human);
  console.log(`[discover] +${detected.length} terrain-detected summits (nationwide).`);
  return preserveEnrichmentByLocation(
    preserveEnrichment([...scored, ...listed, ...detected], parts.existing),
    parts.existing,
  );
}

// ---- CLI shell: wire the real network fetchers and rewrite treks.json. ------

/**
 * What one run may spend waiting out a busy Overpass, all regions together. A
 * run takes 3-5 h of a 6 h job, and one cancelled there lands nothing at all.
 */
const OVERPASS_PATIENCE_MS = 20 * 60_000;

function liveFetchers(): DiscoverFetchers {
  const patience: Patience = { leftMs: OVERPASS_PATIENCE_MS };
  return {
    peaks: (origin, radiusKm) => fetchPeaks(origin, radiusKm, patience),
    manualPeaks: (origin, radiusKm) => manualPeaksNear(origin, radiusKm),
    elevations: (points) => fetchElevations(points),
    // Tourism/amenity density is a nice-to-have obscurity signal, not essential:
    // a failure degrades to "no nearby amenities" rather than losing the region.
    tourismPoints: (origin, radiusKm) =>
      fetchTourismPoints(origin, radiusKm, patience).catch((err) => {
        console.warn(
          `[discover] ${origin.name}: tourism lookup failed (${(err as Error).message})`,
        );
        return [];
      }),
    // A short summary only when an article sits *essentially on* the peak
    // (≤250 m) — a wider radius grabs a neighbouring named peak and mislabels
    // this one. A photo may come from that article or, failing that, a nearby
    // Commons file (area imagery, clearly credited). Plus the nearest town.
    // Every step is best-effort — a truly-unknown peak simply gets fewer.
    enrich: async ({ lat, lng }) => {
      const out: PeakEnrichment = {};
      const title = await fetchNearestArticle(lat, lng, 250);
      if (title) {
        const wiki = await fetchWiki(title).catch(
          () => ({}) as Awaited<ReturnType<typeof fetchWiki>>,
        );
        if (wiki.summary) out.highlights = wiki.summary;
        if (wiki.image) out.image = wiki.image;
      }
      // Up to 3 nearby Commons photos (gallery); the first also serves as the
      // hero when the article gave none.
      const photos = await fetchNearbyPhotos(lat, lng, 2000, 3);
      if (photos.length > 0) {
        out.gallery = photos;
        if (!out.image) out.image = photos[0];
      }
      const town = await fetchNearestTown(lat, lng);
      if (town) out.nearestTown = town;
      return out;
    },
    trailAndPois: (peak) => fetchTrailAndPois(peak, fetchElevations),
  };
}

/** One region this run was due to recompute and did not. */
export interface FailedRegion {
  name: string;
  reason: string;
}

/**
 * Recompute every region, keeping the good ones when others fail. OSM discovery
 * runs as per-origin "enrichment islands" (Overpass can't take an all-India
 * peaks query in one bite); records are region-free (spec 30), so a summit
 * reachable from two origins appears once — last write wins.
 *
 * Every region is due on every run, so one that is not in `succeeded` failed.
 */
export async function recomputeRegions(
  origins: readonly Origin[],
  existing: Trek[],
  fetchers: DiscoverFetchers,
): Promise<{ records: Trek[]; succeeded: Origin[]; failed: FailedRegion[] }> {
  const curated = existing.filter((t) => t.tier === "curated");
  const byId = new Map<string, Trek>();
  const succeeded: Origin[] = [];
  const failed: FailedRegion[] = [];
  for (const origin of origins) {
    const config = configFor(origin);
    try {
      console.log(`[discover] ${origin.name}: discovering peaks within ${config.radiusKm} km…`);
      const treks = dedupeAgainstCurated(await precomputeRegion(origin, fetchers, config), curated);
      // An Overpass timeout can return no elements rather than throwing —
      // treat as failure so the region's prior records are kept.
      if (treks.length === 0) throw new Error("0 peaks returned");
      for (const t of treks) byId.set(t.id, t);
      succeeded.push(origin);
      console.log(`[discover] ${origin.name}: ${treks.length} ranked discovery peaks.`);
    } catch (err) {
      const reason = (err as Error).message;
      failed.push({ name: origin.name, reason });
      console.warn(`[discover] ${origin.name} failed, keeping its prior records: ${reason}`);
    }
  }

  // Preserve existing OSM/manual records that this run did NOT reproduce and
  // that are not inside any successfully recomputed region (e.g. a failed
  // region's peaks, or historical records beyond the enrichment islands).
  const inSucceeded = (t: Trek): boolean =>
    succeeded.some((o) => distanceFrom(o, t) <= configFor(o).radiusKm);
  for (const t of existing) {
    if (t.tier !== "discovery") continue;
    if (!/^(osm|manual)-/.test(t.id)) continue;
    if (!byId.has(t.id) && !inSucceeded(t)) byId.set(t.id, t);
  }
  return { records: [...byId.values()], succeeded, failed };
}

/**
 * Tell the workflow whether every region was recomputed (spec 10). Not an exit
 * code: the regions that worked must still land, so refresh-data.yml lands them
 * first and fails the run afterwards, on this output.
 */
export function reportRegions(
  failed: FailedRegion[],
  total: number,
  outputFile: string | undefined = process.env.GITHUB_OUTPUT,
): void {
  if (failed.length > 0) {
    // One line: a workflow command ends at the first newline.
    const why = failed
      .map((f) => `${f.name} (${f.reason})`)
      .join("; ")
      .replace(/\s+/g, " ");
    console.error(`::error::[discover] ${failed.length} of ${total} regions failed: ${why}`);
  }
  if (outputFile) {
    appendFileSync(outputFile, `regions=${failed.length === 0 ? "complete" : "incomplete"}\n`);
  }
}

export async function main(): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url));
  const file = resolve(here, "../src/data/treks.json");
  const existing = JSON.parse(readFileSync(file, "utf8")) as Trek[];
  // Read first: a damaged snapshot throws, and after the regions it would throw
  // away 3-5 h of work (spec 10).
  const summits = [...geonamesSummitsAll(), ...extraSummitsAll()];
  const terrainSummits = detectedSummitsAll();
  const human = humanNames();
  const fetchers = liveFetchers();

  // Attach terrain to the curated treks (Bengaluru) — best-effort.
  let enrichedCurated = existing.filter((t) => t.tier === "curated");
  try {
    enrichedCurated = await enrichCuratedTerrain(enrichedCurated, fetchers.elevations);
    console.log(`[discover] attached terrain to ${enrichedCurated.length} curated treks.`);
  } catch (err) {
    console.warn(`[discover] curated terrain skipped: ${(err as Error).message}`);
  }
  const curatedById = new Map(enrichedCurated.map((t) => [t.id, t]));

  const regions = process.argv.includes("--curated") ? [] : PRESET_ORIGINS;
  const { records, succeeded, failed } = await recomputeRegions(regions, existing, fetchers);

  const curated = existing
    .filter((t) => t.tier === "curated")
    .map((t) => curatedById.get(t.id) ?? t);
  const next = assembleDataset({
    curated,
    osm: records,
    listed: summits,
    detected: terrainSummits,
    human,
    existing,
  });

  const ds = validateDataset(next);
  if (!ds.ok) throw new Error(`[discover] dataset invalid: ${ds.error}`);
  writeFileSync(file, JSON.stringify(ds.treks) + "\n", "utf8");
  const discoveryTotal = ds.treks.filter((t) => t.tier === "discovery").length;
  console.log(
    `[discover] wrote ${ds.treks.length} treks (${discoveryTotal} discovery total; ` +
      `${succeeded.length} of ${regions.length} regions recomputed this run) → ${file}`,
  );
  reportRegions(failed, regions.length);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error((err as Error).message);
    process.exit(1);
  });
}
