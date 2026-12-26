# 19 — Lazy, on-open enrichment

## Purpose

Most discovery pins — especially the ~5,900 GeoNames summits — ship with only a name, coordinate,
and terrain rank. Baking a photo/summary/town for every one is far too much build work (and
Wikidata, spec 18, proved a near-empty source). Instead, fetch that context **in the browser, the
moment a user opens a pin**: a nearby Commons photo, a nearby-Wikipedia summary, and the nearest
town. Only what's viewed costs anything, so it scales to any number of pins at **zero build/dataset
cost** — and needs no backend, since all three APIs are CORS-enabled.

## A. Client library

`src/lib/enrich.ts`:

- Pure parsers (unit-tested): `parseNearbyPhoto` (`src/lib/commons.ts`, §C), `parseWikiTitle` (list=geosearch), `parseWikiSummary` (REST summary extract,
  drops disambiguation, truncates), `parseNominatimTown` (reverse geocode → town/village/city…).
- `fetchLiveEnrichment(lat, lng, { onPart, signal, … })` runs the lookups side by side, each
  independent and best-effort; the summary chains off the geosearch title. `onPart` is called as
  each one lands, so a slow or failing source never holds up the others. Once `signal` aborts
  nothing more is asked for: no second step, no retry. `getJson` is injectable for tests; the
  default uses `fetch` against:
  - `commons.wikimedia.org/w/api.php` (`origin=*`) — photo within 1 km (§C),
  - `en.wikipedia.org` geosearch (250 m) + REST `page/summary`,
  - `nominatim.openstreetmap.org/reverse` — nearest town.
    All return `Access-Control-Allow-Origin: *` (verified).
- The result names the sources that **failed** (`failed`). A field that is absent and not in
  `failed` was looked up and there was none. MediaWiki reports failure as HTTP 200 with an
  `error` body, so the body is read: "too busy" is asked once more after 2 s, then counts as failed.
  That wait holds up only the source it is for.

## B. Detail panel

`TrekDetail` fetches once per pin (module-level session cache → reopening is instant, no refetch).
Only an answer from every source is cached: if any failed, what did arrive is shown and reopening
the pin asks again. Each source shows as it lands. Leaving the pin aborts its lookup, and a late
answer never shows on the next pin. It fetches
**only** for discovery pins missing baked `image` / `highlights` / `nearestTown`; curated and
already-enriched treks skip the network entirely. Rendered values prefer baked data and fall back
to the live result: `image = trek.image ?? live.image`, etc. A subtle "Looking for nearby photos &
notes…" status shows while fetching, and stops when the panel moves to another pin. If the photo
lookup failed it says so ("Couldn't check for nearby photos"); finding none just shows less.

## C. The nearby photo

Until 2026-12-24 the live lookup never found a photo: the request lacked `ggsnamespace=6` (files),
so it searched gallery pages. What it asks for and accepts now:

- **Files only**, up to 20, with their coordinates. The reply is in page-id order and its `index` is
  not a distance rank (files 0 m away came back with index 4 and 5), so the nearest is worked out
  from the coordinates. A file with no coordinates or no licence is skipped.
- **Within 1 km.** In 2,000 of the pins with no photo (random sample, 2026-12-24) the median
  distance to the next pin was 1.3 km; 79% had another pin within 2 km, the old limit, and 28%
  within 1 km. At 2 km a photo is as likely to be of another hill. The tighter limit costs little:
  of 60 random pins, 5 had any file within 1 km and 6 within 2 km.
- **Photographs only** (`isPhoto`): JPEG or WebP, and not titled or categorised as a map, diagram,
  plan or logo. Photographs from orbit are dropped too: they are geotagged by the ground below, and
  were most of what the 60-pin sample found. Some real photos saved as PNG are lost by this.
- **Never passed off as the summit.** The caption reads "Nearby photo, not necessarily of this
  summit. Geotagged about 90 m away: “title” by author, licence", with the file page as its source,
  and the alt text is "Photo taken near …". Under 50 m it says "within 50 m".
- **The author, and only the author** (`authorText`, shared with the pipeline). Some iNaturalist
  imports leave a "Depicted place: … (coordinates)" template in the author field, after the author's
  own paragraph. That exact shape is cut. If anything else is mixed in, or the field runs past 120
  characters (some hold a message to reusers), nothing is guessed: the credit reads "the author
  named on the file page", which the caption links to. An email address in the field is dropped
  (spec 31).

The pipeline (`scripts/sources/commons.ts`, spec 11) already asked for files, but kept page-id order
and took maps. It now uses the same `isPhoto` and keeps geosearch's nearest-first order. "Too busy"
is asked up to three times; a lookup that still fails is logged and finds none, so it cannot lose the
region (spec 31's error-path contract).

A refresh replaces a baked photo only when its lookup **finds** one. When it finds none, discovery
carries the old photo over (spec 10), whether or not that photo would be accepted today. So the 11
discovery pins whose only baked photos were taken from orbit (e.g. `osm-13811977141`,
`osm-5101636062`; counted 2026-12-24) keep them. The pipeline also still searches 2 km, does not
require a licence, and bakes no "nearby" caption, so those photos carry the hill's name as alt text.
Both are open: see issue #129.

## Etiquette

On-open, per-pin lookups are light (one burst per pin the user actually opens, cached thereafter) —
within the Wikimedia/Nominatim usage policies for a low-traffic static site. No key, no backend.

## Verification

- Nearby photo: `src/lib/commons.test.ts` and `scripts/sources/commons.test.ts`, on replies recorded
  from the live API (`src/lib/__fixtures__/commons-nearby.json` has where and when). The weekly live
  check expects at least one photo at Nandi Hills (spec 42 §A).
- Pipeline: retry, report and nearest first in `scripts/sources/adapters.test.ts`.
- Failed, none and found, the 2 s wait, sources landing apart, and nothing asked after leaving:
  `src/lib/enrich.test.ts`; asked again or remembered, and "Looking…"
  stopping when the panel moves on: `src/components/TrekDetail.test.tsx`.
- Unit: the parsers + `fetchLiveEnrichment` orchestration (injected `getJson`: source
  chaining, per-source failure isolation). No network.
- Component: `TrekDetail` renders a fetched photo + summary + town for a bare `gn-*` discovery pin
  (mocked `fetchLiveEnrichment`), and does **not** fetch for a curated trek.
