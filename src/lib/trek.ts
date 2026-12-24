// Canonical Trek / Origin data model + runtime validation.
// Source of truth: specs/01-data-model.md. The pipeline (scripts/*) and the
// app (src/*) both depend on these types and validators agreeing.

export type Difficulty = "Easy" | "Moderate" | "Hard";
export type TrekType = "Hill" | "Monolith" | "Cave" | "Fort" | "Pilgrimage";
export type Tier = "curated" | "discovery";

/**
 * Something notable ON the hill itself (spec 22), from OSM tags within ~600 m of
 * the summit. Deliberately excludes viewpoint/water: those come from the wider
 * trailhead-POI query and are already reported as `pois` with a distance, so
 * listing them here would both double-report and overstate how close they are.
 */
export type HillFeature = "fort" | "temple" | "cave" | "ruins";
export const HILL_FEATURES: HillFeature[] = ["fort", "temple", "cave", "ruins"];

/** Valid `landCover` labels (spec 26) — mirrors WORLDCOVER_LABELS values. */
export const LAND_COVERS: string[] = [
  "Forest",
  "Shrubland",
  "Grassland",
  "Cropland",
  "Built-up",
  "Bare / sparse",
  "Snow & ice",
  "Water",
  "Wetland",
  "Mangroves",
  "Moss & lichen",
];

export interface TrekImage {
  url: string;
  attribution: string; // required when url is present (license credit)
}

export interface Trek {
  id: string; // stable slug, e.g. "skandagiri"
  name: string;
  // The hill itself: its summit, or near it when `summitUnknown` (spec 48).
  lat: number;
  lng: number;
  // Where the drive ends (spec 48): the mapped parking for this hill, with the
  // map object it was read from. Absent when no source gives one.
  trailhead?: { lat: number; lng: number; source: string };
  // No source places the exact top (spec 48): the pin is approximate, and no
  // terrain is computed at it.
  summitUnknown?: true;
  // Origin id this record was curated for (curated tier only). Discovery pins
  // are nationwide and region-free (spec 30) — the app filters by DISTANCE
  // from whatever origin the user searched, never by city membership.
  cityId?: string;
  tier: Tier;

  // Distances/measures (optional for discovery treks)
  distanceKm?: number; // road distance from the origin (OSRM)
  driveTimeMin?: number;
  elevationM?: number;
  trailLengthKm?: number;
  trailType?: "one-way" | "round-trip";
  durationHrs?: string; // "2–3"

  // Topography (computed at build time for discovery peaks; spec 11)
  reliefM?: number; // local relief (max − min) over the sampled DEM window
  prominenceProxyM?: number; // summit − lowest neighbour (windowed proxy)
  meanSlopeDeg?: number;
  terrainConfidence?: number; // [0,1]; low for sub-DEM-noise-floor relief
  discoveryScore?: number; // [0,1]; topography × obscurity rank
  estimatedDifficulty?: Difficulty; // terrain-derived; read via gradeOf (spec 46)
  // Nearest OSM walking path to the summit (spec 14): polyline + measures +
  // optional per-vertex elevation (aligned to coords) for the profile chart.
  trail?: { coords: [number, number][]; lengthKm: number; gainM: number; profile?: number[] };

  // Classification & planning (rich = curated)
  difficulty?: Difficulty;
  type?: TrekType[];
  bestSeason?: string; // "Oct–Feb"; read via seasonOf (spec 46)
  permitRequired?: boolean;
  entryFee?: string; // "₹250 / head" | "Free"
  nightTrek?: boolean;
  highlights?: string;
  nearestTown?: string;
  // Other names the place goes by (spec 25) — colonial-era, transliteration, or
  // local variants from GeoNames. Searchable and shown as "also known as".
  altNames?: string[];
  // Dominant ground cover around the summit (spec 26, ESA WorldCover 10 m) —
  // what the climb is like underfoot: forest, shrub, grass, bare rock…
  landCover?: string;
  image?: TrekImage;
  gallery?: TrekImage[]; // extra nearby Commons photos (spec 15)
  // Nearby trailhead POIs (spec 15): nearest of each kind to the summit.
  pois?: { kind: "parking" | "water" | "viewpoint"; lat: number; lng: number; distM: number }[];
  // Coordinate-verified excerpt from a public-domain gazetteer (spec 21). Kept
  // separate from `highlights` because it is a HISTORICAL description, not
  // current fact, and must always be shown with its source + year.
  historicalNote?: { text: string; source: string; year: number; url?: string };
  // The protected area (sanctuary / national park / reserve) enclosing the
  // summit, from OSM boundaries (spec 24) — entry there is usually regulated.
  protectedArea?: string;
  // Heritage designation of a monument on/at the summit, from Wikidata P1435
  // (spec 24), e.g. "Monument of National Importance".
  heritage?: string;
  // What's ON the hill, from OSM (spec 22) — fort ruins, a summit temple, a
  // viewpoint, caves, water. Often the real reason to pick one hill over another.
  hillFeatures?: HillFeature[];

  // Provenance
  sources: string[]; // URLs; ≥1 for curated
  verified: boolean;
  // True when this summit was found by scanning the DEM itself (spec 27) —
  // no name database lists it; the name is a placeholder.
  detected?: boolean;
}

export interface Origin {
  id: string; // "bangalore"
  name: string; // "Bengaluru"
  lat: number;
  lng: number;
}

export const DEFAULT_ORIGIN: Origin = {
  id: "bangalore",
  name: "Bengaluru",
  lat: 12.9716,
  lng: 77.5946,
};

const DIFFICULTIES: Difficulty[] = ["Easy", "Moderate", "Hard"];
const TIERS: Tier[] = ["curated", "discovery"];

type ValidateResult = { ok: true; trek: Trek } | { ok: false; error: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Validate one record against the Trek contract. On success returns the typed
 * trek; on failure returns a message naming the offending trek id and field so
 * the build can pinpoint bad data.
 */
export function validateTrek(input: unknown): ValidateResult {
  if (!isRecord(input)) return { ok: false, error: "trek must be an object" };

  // id is needed first so every later error can name the record.
  const id = input.id;
  if (typeof id !== "string" || id.length === 0) {
    return { ok: false, error: "trek <unknown>: field 'id' must be a non-empty string" };
  }
  const fail = (field: string, why: string): ValidateResult => ({
    ok: false,
    error: `trek '${id}': field '${field}' ${why}`,
  });

  if (typeof input.name !== "string" || input.name.length === 0) {
    return fail("name", "must be a non-empty string");
  }
  if (typeof input.lat !== "number" || input.lat < -90 || input.lat > 90) {
    return fail("lat", "must be a number in [-90, 90]");
  }
  if (typeof input.lng !== "number" || input.lng < -180 || input.lng > 180) {
    return fail("lng", "must be a number in [-180, 180]");
  }
  if (
    input.cityId !== undefined &&
    (typeof input.cityId !== "string" || input.cityId.length === 0)
  ) {
    return fail("cityId", "must be a non-empty string when present");
  }
  if (typeof input.tier !== "string" || !TIERS.includes(input.tier as Tier)) {
    return fail("tier", "must be 'curated' or 'discovery'");
  }
  if (!Array.isArray(input.sources) || !input.sources.every((s) => typeof s === "string")) {
    return fail("sources", "must be an array of strings");
  }
  if (typeof input.verified !== "boolean") {
    return fail("verified", "must be a boolean");
  }

  // Optional numeric ranges.
  if (input.elevationM !== undefined) {
    if (typeof input.elevationM !== "number" || input.elevationM < 0 || input.elevationM > 9000) {
      return fail("elevationM", "must be a number in [0, 9000]");
    }
  }
  if (input.distanceKm !== undefined) {
    if (typeof input.distanceKm !== "number" || input.distanceKm < 0) {
      return fail("distanceKm", "must be a number >= 0");
    }
  }
  if (input.difficulty !== undefined && !DIFFICULTIES.includes(input.difficulty as Difficulty)) {
    return fail("difficulty", "must be one of Easy, Moderate, Hard");
  }

  // Topography fields (spec 11) — optional; range-checked like elevationM.
  const inRange = (field: string, lo: number, hi: number): ValidateResult | null => {
    const v = input[field];
    if (v === undefined) return null;
    if (typeof v !== "number" || Number.isNaN(v) || v < lo || v > hi) {
      return fail(field, `must be a number in [${lo}, ${hi}]`);
    }
    return null;
  };
  const rangeError =
    inRange("reliefM", 0, 9000) ??
    inRange("prominenceProxyM", 0, 9000) ??
    inRange("meanSlopeDeg", 0, 90) ??
    inRange("terrainConfidence", 0, 1) ??
    inRange("discoveryScore", 0, 1);
  if (rangeError) return rangeError;
  if (
    input.estimatedDifficulty !== undefined &&
    !DIFFICULTIES.includes(input.estimatedDifficulty as Difficulty)
  ) {
    return fail("estimatedDifficulty", "must be one of Easy, Moderate, Hard");
  }

  // Trail (spec 14): a coords polyline + non-negative measures.
  if (input.trail !== undefined) {
    const t = input.trail as { coords?: unknown; lengthKm?: unknown; gainM?: unknown };
    const okCoords =
      Array.isArray(t.coords) &&
      t.coords.length > 0 &&
      t.coords.every(
        (c) =>
          Array.isArray(c) &&
          c.length === 2 &&
          typeof c[0] === "number" &&
          typeof c[1] === "number",
      );
    if (!okCoords) return fail("trail.coords", "must be a non-empty array of [lat, lng] pairs");
    if (typeof t.lengthKm !== "number" || t.lengthKm < 0) {
      return fail("trail.lengthKm", "must be a number ≥ 0");
    }
    if (typeof t.gainM !== "number" || t.gainM < 0) {
      return fail("trail.gainM", "must be a number ≥ 0");
    }
    if (
      (t as { profile?: unknown }).profile !== undefined &&
      !(
        Array.isArray((t as { profile?: unknown }).profile) &&
        ((t as { profile: unknown[] }).profile as unknown[]).every((n) => typeof n === "number")
      )
    ) {
      return fail("trail.profile", "must be an array of numbers");
    }
  }

  // Image: a url requires an attribution (licensing requirement).
  const validImage = (v: unknown): boolean =>
    isRecord(v) &&
    typeof v.url === "string" &&
    v.url.length > 0 &&
    typeof v.attribution === "string" &&
    v.attribution.length > 0;
  if (input.image !== undefined && !validImage(input.image)) {
    return fail("image", "must have a non-empty url and attribution");
  }
  if (input.gallery !== undefined) {
    if (!Array.isArray(input.gallery) || !input.gallery.every(validImage)) {
      return fail("gallery", "must be an array of {url, attribution}");
    }
  }

  // POIs (spec 15): nearest trailhead features.
  if (input.pois !== undefined) {
    const KINDS = ["parking", "water", "viewpoint"];
    const okPois =
      Array.isArray(input.pois) &&
      input.pois.every(
        (p) =>
          isRecord(p) &&
          KINDS.includes(p.kind as string) &&
          typeof p.lat === "number" &&
          typeof p.lng === "number" &&
          typeof p.distM === "number" &&
          p.distM >= 0,
      );
    if (!okPois) return fail("pois", "must be an array of {kind, lat, lng, distM}");
  }

  // Historical note (spec 21): must carry its provenance, or it reads as fact.
  if (input.historicalNote !== undefined) {
    const h = input.historicalNote;
    const okNote =
      isRecord(h) &&
      typeof h.text === "string" &&
      h.text.length > 0 &&
      typeof h.source === "string" &&
      h.source.length > 0 &&
      typeof h.year === "number" &&
      h.year >= 1500 &&
      h.year <= 2100 &&
      (h.url === undefined || typeof h.url === "string");
    if (!okNote) {
      return fail("historicalNote", "must be {text, source, year, url?} with a plausible year");
    }
  }

  // Trailhead (spec 48): a point nobody can trace is worse than none.
  if (input.trailhead !== undefined) {
    const h = input.trailhead;
    const within = (v: unknown, limit: number): boolean =>
      typeof v === "number" && Math.abs(v) <= limit;
    const okHead =
      isRecord(h) &&
      within(h.lat, 90) &&
      within(h.lng, 180) &&
      typeof h.source === "string" &&
      h.source.length > 0;
    if (!okHead) return fail("trailhead", "must be {lat, lng, source} on the globe");
  }
  if (input.summitUnknown !== undefined && input.summitUnknown !== true) {
    return fail("summitUnknown", "must be true when present");
  }

  // Terrain-detected flag (spec 27).
  if (input.detected !== undefined && input.detected !== true) {
    return fail("detected", "must be true when present");
  }

  // Land cover (spec 26): must be one of the WorldCover-derived labels.
  if (input.landCover !== undefined) {
    if (typeof input.landCover !== "string" || !LAND_COVERS.includes(input.landCover)) {
      return fail("landCover", `must be one of ${LAND_COVERS.join(" | ")}`);
    }
  }

  // Alternate names (spec 25): short non-empty strings.
  if (input.altNames !== undefined) {
    const ok =
      Array.isArray(input.altNames) &&
      input.altNames.length > 0 &&
      input.altNames.every((n) => typeof n === "string" && n.length > 0 && n.length <= 60);
    if (!ok) return fail("altNames", "must be a non-empty array of short strings");
  }

  // Protected area + heritage designation (spec 24): non-empty strings.
  if (input.protectedArea !== undefined) {
    if (typeof input.protectedArea !== "string" || input.protectedArea.length === 0) {
      return fail("protectedArea", "must be a non-empty string");
    }
  }
  if (input.heritage !== undefined) {
    if (typeof input.heritage !== "string" || input.heritage.length === 0) {
      return fail("heritage", "must be a non-empty string");
    }
  }

  // Hill features (spec 22).
  if (input.hillFeatures !== undefined) {
    const okFeat =
      Array.isArray(input.hillFeatures) &&
      input.hillFeatures.every((f) => HILL_FEATURES.includes(f as HillFeature));
    if (!okFeat) return fail("hillFeatures", `must be a subset of ${HILL_FEATURES.join("|")}`);
  }

  // Tier-specific provenance rules.
  const tier = input.tier as Tier;
  if (tier === "curated") {
    if (input.sources.length < 1) return fail("sources", "curated treks need >= 1 source");
    if (input.verified !== true) return fail("verified", "curated treks must be verified");
  } else if (input.verified !== false) {
    return fail("verified", "discovery treks must have verified === false");
  }

  return { ok: true, trek: input as unknown as Trek };
}

export function isTrek(input: unknown): input is Trek {
  return validateTrek(input).ok;
}

type DatasetResult = { ok: true; treks: Trek[] } | { ok: false; error: string };

/**
 * Validate a whole dataset: every record must pass validateTrek and all ids
 * must be unique. Used by `validate:data` and the pipeline's final gate.
 */
export function validateDataset(input: unknown): DatasetResult {
  if (!Array.isArray(input)) return { ok: false, error: "dataset must be an array" };

  const treks: Trek[] = [];
  const seen = new Set<string>();
  for (const record of input) {
    const r = validateTrek(record);
    if (!r.ok) return { ok: false, error: r.error };
    if (seen.has(r.trek.id)) {
      return { ok: false, error: `duplicate trek id '${r.trek.id}'` };
    }
    seen.add(r.trek.id);
    treks.push(r.trek);
  }
  return { ok: true, treks };
}
