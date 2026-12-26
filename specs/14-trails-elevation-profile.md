# 14 — Trail paths & elevation profile

## Purpose

Turn a discovery pin into a **trail**: draw the nearest OpenStreetMap walking path to a
summit, show its **length** and **elevation gain**, and an **elevation profile** — the core
of what makes Trailforks useful. Build-time + free data only (Overpass geometry + DEM).

## Scope

- For the **top-ranked** discovery peaks per region (a small `trailLimit`, plus manual peaks),
  find the nearest OSM path and attach a `trail` (polyline + length + gain + per-vertex
  elevations). Bounded to the top peaks because each trail is an extra Overpass + DEM call.
- A peak with no mapped path nearby simply has no `trail` (best-effort, never fails a region).

## Mechanism

1. **Ways** — Overpass `way(around:1200,lat,lng)[highway~"^(path|footway|track|steps)$"];out geom;`
   (best-effort; failure → no trail).
2. **Pick** — the way whose nearest vertex is closest to the summit, within ~250 m (else none).
3. **Simplify** — downsample to ≤ `MAX_TRAIL_POINTS` (30) vertices to bound JSON size.
4. **Measure** — `lengthKm` = haversine sum over vertices; sample vertex elevations via
   `fetchElevations` (Open-Meteo → OpenTopoData failover); `gainM` = Σ positive deltas;
   `profile` = per-vertex elevation (for the chart).

## Across refreshes

A refresh asks only for each region's top-ranked peaks, so most weeks a given peak is not asked
at all. Discovery did not carry `trail` or `pois`, so each week it dropped every one it had not
just fetched (14 of 39 trails on 2026-11-30; Kudremukha, Kumara Parvatha and Kodachadri among
those lost).

- **Given** a record that had a trail or POIs, **when** a refresh does not ask, the lookup fails,
  or the answer holds none, **then** it keeps the previous value (`DISCOVERY_CARRIED`). One empty
  answer is not evidence that a path is gone. A new answer that holds some replaces the old.
- **Given** the summit is now more than 120 m from where it was, **then** neither is carried,
  even under the same id (`carries`): terrain ids are reused by rescans.
- `seenOn` (YYYY-MM-DD, UTC) on the trail and on each POI is the day OSM last returned it. A
  carried value keeps its old date, so an old date reads "not confirmed since", never "gone".
- **Nothing drops a trail automatically** except a moved summit. Removing one that OSM no longer
  has is a reviewed edit to the data.
- A failed lookup and an answer with no path are reported apart (CON-VER-009): each region logs
  how many lookups found a path, answered with none, or failed.
- **Given** the same path comes back while the elevation service is down, **then** it keeps the
  gain and profile measured before (`withKnownClimb`); a path that changed does not.
- **Given** two overlapping regions, **when** the later one ranks a peak too low to ask, **then**
  the earlier one's answer stands (`recomputeRegions`).
- The drift guard counts both fields, and refuses a weekly refresh in which any record that did
  not move lost either (spec 10).

`scripts/restore-trails.ts` put back what was lost before this: it reads every committed version
of `treks.json` and copies the newest trail and POIs onto the same record, meaning the same id
within 120 m. Its dates come from the commit in which that geometry last (re)appeared. Later
versions that merely repeat it do not move the date, since nothing shows OSM was asked again; the
true last sighting may be later. Undated values still in the data are dated the same way.

## Interfaces & data contracts

```ts
// src/lib/trek.ts — trail gains an optional profile, and the day OSM last returned it:
trail?: { coords: [number, number][]; lengthKm: number; gainM: number; profile?: number[]; seenOn?: string };

// scripts/sources/trails.ts (pure + one fetch)
parseTrailWays(json: unknown): [number, number][][];          // ways → polylines
pickNearestTrail(ways, summit, maxM=250): [number,number][] | undefined;
simplifyPath(coords, maxPoints): [number, number][];
pathLengthKm(coords): number;
fetchTrail(summit, fetchElev): Promise<Trek["trail"] | undefined>;  // best-effort

// scripts/discover-precompute.ts
DiscoverFetchers.trail?(peak): Promise<Trek["trail"] | undefined>;  // called for top `trailLimit` + manual
RegionConfig.trailLimit: number;  // Bengaluru 40, others 20
```

## UI

- `TrekMap.tsx`: when a trek with a `trail` is selected, draw its `coords` as a `Polyline`
  above the pins (trail-green, rounded).
- `TrekDetail.tsx`: `Fact` rows "Trail length" (~X km) and "Elevation gain" (~Y m), and a small
  **inline SVG elevation profile** (x = cumulative distance, y = profile elevation) — dependency-
  free; follow the `dataviz` skill for colour/scale. Shown only when `trail.profile` exists.
- GPX (spec 13) already serialises `trail.coords` as a `<trk>`.

## Edge cases

- No path within 250 m → no trail (most peaks). Path with < 2 usable elevations → no `profile`
  (still show length/gain if computable). Flat trail → gain 0.

## Test cases (TDD)

- `parseTrailWays`: ways with `geometry` → polylines; malformed dropped.
- `pickNearestTrail`: picks the closest way; returns undefined beyond `maxM`.
- `simplifyPath`: never exceeds maxPoints; keeps first/last.
- `pathLengthKm`: matches a hand-computed multi-segment length.
- `precomputeRegion`: a peak with an injected trail fetcher gains a valid `trail`; validation
  accepts it; GPX emits a `<trk>`.

## Verification

- `scripts/discover-precompute.test.ts`, "trails and trailhead POIs across refreshes (spec 14)":
  kept, replaced, dropped on a move, the climb kept, overlapping regions, the lookup tally.
- `scripts/sources/trails.test.ts`, "fetchTrailAndPois provenance (spec 14)": dated finds; failed
  apart from empty.
- `scripts/build-tools.test.ts`, "counts trails and POIs, and names each record that lost one".
- `scripts/restore-trails.test.ts`; `src/lib/trek.test.ts` rejects a `seenOn` that is not a day.

## Out of scope

- Routing/turn-by-turn; choosing among multiple trails; trail difficulty grading.
