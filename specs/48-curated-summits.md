# 48 — Curated summits: the hill, and where the drive ends

## Purpose

A curated trek had one coordinate, and nothing said what it was a coordinate of (issue #110). The
app sampled terrain at it, measured the sun and the road to it, and sent people to it. The issue
supposed these points were trailheads. Checked against OpenStreetMap, Wikidata, GeoNames and the
DEM on 2026-12-24, most were neither trailhead nor summit: 14 of the 16 lay between 1.7 and 23.7 km from
the hill they named. Twelve read as less than 50 m of relief, which is why they looked flat.

## Requirements

- **`lat`/`lng` is the hill.** It is the summit as a named map object gives it. Terrain, sun times,
  climate, land cover, the marker, the search radius and any drawing use it.
- **`trailhead?: { lat, lng, source }` is where the drive ends**, with the URL of the map object it was
  read from. Google Maps directions and the road distance use it. It is only ever a mapped parking,
  and the app calls it that: no source here says where a path starts.
- **Without a trailhead, directions go to the hill, and the app says so.** The same sentence appears
  on discovery peaks, for which it is equally true.
- **`summitUnknown: true` when no source places the top.** The pin is then approximate and labelled so,
  and the record carries no terrain: figures sampled part-way up a hill are not the hill's.
- **Every point has a source and an access date.** `CURATED_PROVENANCE` in `scripts/seed/bangalore.ts`
  holds them, and a test refuses a seed without one.
- **An elevation is corrected only against a cited source**, and only when it is more than 50 m out.
  Smaller disagreements are listed below, not settled.
- **One pin per hill.** A discovery peak within 0.4 km of a curated summit is that hill, in every layer,
  records kept from earlier runs included. It was 0.7 km while the points were rough; at the summit that
  would hide separate hills, such as Biligudda, 0.50 km from Savandurga. `sameAs` lists twins a person
  reviewed that lie further off. A hill whose summit is unknown drops only its `sameAs`: the
  neighbour may be the real top.
- **GPX** carries the parking as a second waypoint.
- **Nearby facilities** (spec 15) link to their place on the map.
- After a change to the curated seed, `--curated` re-derives only what depends on it:

  ```sh
  npm run build:data
  npm run build:discovery -- --curated
  npm run build:landcover -- --curated
  npm run build:hillfeatures -- --curated
  npm run build:chunks && npm run build:slugs && npm run build:search && npm run build:sitemap
  ```

## Where each point comes from

All read on 2026-12-24. "Moved" is the distance from the old coordinate. DEM is the height the
terrain tiles give at the new point, and "stated" is the elevation the record shows.

| Trek               | Point (OSM)                                   | Moved (km) | Stated (m) | DEM (m) | Parking (OSM)    |
| ------------------ | --------------------------------------------- | ---------- | ---------- | ------- | ---------------- |
| Skandagiri         | peak, node 447878377                          | 9.48       | 1450       | 1430    | node 791370160   |
| Nandi Hills        | peak, node 331759793                          | 0.14       | 1478       | 1474    | way 396673910    |
| Savandurga         | peak, node 10763170459                        | 0.38       | 1226       | 1185    | node 10763170457 |
| Makalidurga        | peak, node 3988127393                         | 17.77      | 1117       | 1141    | way 891131284    |
| Anthargange        | peak, node 676520030 (approximate, see below) | 10.65      | 1226       | 1072    | way 1246225854   |
| Ramadevarabetta    | peak, node 8994102639                         | 4.15       | 915        | 870     | unknown          |
| Kunti Betta        | peak, node 4144562019                         | 17.78      | 882        | 847     | unknown          |
| Channarayana Durga | fort, node 3156734709                         | 23.68      | 1100       | 1110    | node 12096469490 |
| Devarayanadurga    | peak, node 1134502251                         | 17.13      | 1195       | 1154    | unknown          |
| Madhugiri Betta    | peak, node 1132561849                         | 1.69       | 1199       | 1123    | unknown          |
| Shivagange         | peak, node 11593407710                        | 2.73       | 1380       | 1328    | unknown          |
| Kabbaladurga       | peak, node 818937898                          | 16.29      | 1110       | 1064    | unknown          |
| Bilikal Rangaswamy | peak, node 819008637                          | 17.78      | 1191       | 1134    | unknown          |
| Hutridurga         | peak, node 13371780299                        | 9.41       | 1158       | 1108    | unknown          |
| Avalabetta         | peak, node 3861883400                         | 18.47      | 1219       | 1137    | unknown          |
| Huliyurdurga       | fort, node 3347429146                         | 3.84       | 845        | 817     | unknown          |

A 90 m DEM averages a sharp top away, so it reads tens of metres low on a summit. Channarayana Durga
and Huliyurdurga have no mapped peak; their point is the hill fort, and the DEM's highest cell nearby is
within 50 m of it.

**Elevations corrected.** Skandagiri 1350 → 1450, Makalidurga 1190 → 1117 and Huliyurdurga 1062 → 845,
each to the figure in the Wikipedia article the record already cites. Anthargange 1712 → 1226, from
the C.P.R. Environmental Education Centre (<https://ecoheritage.cpreec.org/?p=6772>); PeakVisor gives
1,224 m for the taluk's highest point and the DEM's highest cell near it is 1,222 m. Several trekking
sites repeat 1712 without a source.

**Contradictions left open.** Stated figure first, then what others say:

- Bilikal Rangaswamy 1191; Wikipedia 1152.
- Hutridurga 1158; Wikipedia 1142, OSM 1133.
- Shivagange 1380; OSM 1368.
- Channarayana Durga 1100; Wikipedia 1137 in its article and 1124 in its list of peaks.
- Devarayanadurga 1195; Wikipedia 1204. An unnamed ridge 500–600 m north reads 1232 on the DEM.
- Kunti Betta 882; Wikipedia 878.
- Avalabetta 1219; Komoot 1230, but the DEM's highest cell nearby is 1141.
- Ramadevarabetta: GeoNames 11252151 puts it about 1 km from the OSM and Wikipedia points, which agree.

**Summit unknown.** Anthargange. The only mapped peak of that name reads 1072 m, and ground 276 m
from it reads 1222 m, so the node is not on the top. GeoNames 11278899 "Kolār", 1217 m and 0.32 km away, is probably the
top, but it is a different name on a different record, so it stays a separate pin.

**Dead links.** Three cited Wikipedia pages did not exist. Kabbaladurga now cites `Kabbaldurga` and
Ramadevarabetta `Ramadevarabetta_Vulture_Sanctuary`, both read. The
second is about the vulture sanctuary on that hill, not the hill alone; its coordinate is 0.2 km from the
OSM peak and about 4 km from our old point, which was the one out of place.
Avalabetta has no article, so it cites its OSM node alone.

## Verification

- `src/lib/trek.test.ts` — a trailhead needs a source and a real coordinate; `summitUnknown` is true or absent.
- `src/lib/directions.test.ts`, `src/lib/gpx.test.ts` — the destination, the sentence, the second waypoint.
- `src/components/TrekDetail.test.tsx`, `scripts/lib/trekPage.test.ts` — both surfaces show the parking, and
  admit an unknown start or summit.
- `scripts/seed/bangalore.test.ts` — every seed has a dated map object, and no dead article is cited.
- `scripts/discover-precompute.test.ts` — the 0.4 km rule, reviewed twins, the unknown summit, no terrain on it.
- `scripts/build-data.test.ts` — the road is measured to the trailhead.
- `scripts/build-landcover.test.ts`, `scripts/build-tools.test.ts` — `--curated` touches curated records only.
