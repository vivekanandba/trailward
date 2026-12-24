/**
 * Terrain-detected summits (spec 27). Reads the committed subset produced by
 * scripts/build-detect.ts — summits found by scanning the DEM itself, absent
 * from every name database — and serves the ones near an origin, mirroring
 * sources/geonames.ts.
 */
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import type { Origin } from "../../src/lib/trek";
import { distanceFrom } from "../../src/lib/distance";
import { readNames, readSnapshot, type AcceptedNames } from "../lib/snapshot";
import { isPlausibleSummit, type DetectedSummit } from "../build-detect";

let cache: DetectedSummit[] | null = null;
let humanCache: AcceptedNames | null = null;

/** Community-supplied names (spec 29), keyed by summit id. */
export function humanNames(): AcceptedNames {
  if (!humanCache) {
    const here = dirname(fileURLToPath(import.meta.url));
    humanCache = readNames(resolve(here, "../detected/human-names.json"));
  }
  return humanCache;
}

function all(): DetectedSummit[] {
  if (!cache) {
    const here = dirname(fileURLToPath(import.meta.url));
    const file = resolve(here, "../detected/india-detected.json");
    // Plausibility gate at LOAD (spec 33): even if the committed snapshot
    // carries corrupt records, the pipeline never bakes them again.
    cache = readSnapshot<DetectedSummit>(file).filter(isPlausibleSummit);
  }
  return cache;
}

/** Detected summits within radiusKm of the origin. */
export function detectedSummitsNear(origin: Origin, radiusKm: number): DetectedSummit[] {
  return all().filter((s) => distanceFrom(origin, s) <= radiusKm);
}

/** Every detected summit — the nationwide layer (spec 30). */
export function detectedSummitsAll(): DetectedSummit[] {
  return all();
}
