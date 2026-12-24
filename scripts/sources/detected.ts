/**
 * Terrain-detected summits (spec 27). Reads the committed subset produced by
 * scripts/build-detect.ts — summits found by scanning the DEM itself, absent
 * from every name database — and serves the ones near an origin, mirroring
 * sources/geonames.ts.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import type { Origin } from "../../src/lib/trek";
import { distanceFrom } from "../../src/lib/distance";
import { isPlausibleSummit, type DetectedSummit } from "../build-detect";
import type { Evidence } from "./namecheck";

let cache: DetectedSummit[] | null = null;
let humanCache: HumanNames | null = null;

/** A community name, and the public records that bear it out (spec 47). */
export interface HumanName {
  name: string;
  issue: number;
  evidence?: Evidence[];
}
export type HumanNames = Record<string, HumanName>;

/** How the map says where a community name comes from. */
export function communityHighlights(h: HumanName): string {
  const by = `Named by the community via issue #${h.issue}`;
  if (!h.evidence?.length) return `${by}.`;
  const sources = [...new Set(h.evidence.map((e) => e.source))].join(" and ");
  return `${by}; ${sources} had the name on ${h.evidence[0].checkedOn}.`;
}

export function evidenceUrls(h: HumanName): string[] {
  return (h.evidence ?? []).map((e) => e.url);
}

/** Community-supplied names (spec 29), keyed by summit id. */
export function humanNames(): HumanNames {
  if (!humanCache) {
    const here = dirname(fileURLToPath(import.meta.url));
    try {
      humanCache = JSON.parse(
        readFileSync(resolve(here, "../detected/human-names.json"), "utf8"),
      ) as HumanNames;
    } catch {
      humanCache = {};
    }
  }
  return humanCache;
}

function all(): DetectedSummit[] {
  if (!cache) {
    const here = dirname(fileURLToPath(import.meta.url));
    const file = resolve(here, "../detected/india-detected.json");
    try {
      // Plausibility gate at LOAD (spec 33): even if the committed snapshot
      // carries corrupt records, the pipeline never bakes them again.
      cache = (JSON.parse(readFileSync(file, "utf8")) as DetectedSummit[]).filter(
        isPlausibleSummit,
      );
    } catch {
      cache = []; // subset not built yet → no detected summits
    }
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
