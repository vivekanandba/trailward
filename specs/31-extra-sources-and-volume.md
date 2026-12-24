# 31 — Extra named sources, name inference v2, UI volume, drift guard

## Purpose

After the all-India detection bake (spec 27/30) most pins are honest "Unnamed peak" placeholders.
This spec names as many as open sources allow, and gives the UI controls to tame the rest —
plus the two safety nets the integration taught us we need.

## Extra named summits (`scripts/build-summits-extra.ts`, hand-run: `npm run build:extra`)

Two sources our pipeline never swept nationwide:

- **OSM** `natural=peak/hill` nodes with a `name`, fetched in 2° latitude bands (an all-India
  Overpass query times out). The weekly cron only queries OSM around preset cities, so most of
  India had never been asked. ODbL, no key.
- **Wikidata** mountains in India (`P31/P279* Q8502`, `P17 Q668`, with `P625` coordinates),
  paged through the CC0 SPARQL endpoint with Indian-language label fallback (en → hi/kn/ta/te/
  ml/mr/bn) — regional-Wikipedia-only peaks that GeoNames lacks.

Both are India-masked (the GeoNames density mask from spec 27), deduped within 250 m of true
distance (OSM beats Wikidata — surveyed positions over imported ones), terrain-scored offline from the cached
z12 tiles (same maths as build:geonames), and committed to
`scripts/extra/india-extra-summits.json`. `discover-precompute` merges them into the listed
layer (`toListedTreks` — extras carry `fullId` `osmx-<node>` / `wd-Q…` and their own source
link). Where one lands within 400 m of a terrain-detected pin, the named pin replaces it at the
next rebake: an "Unnamed peak" gains its name.

An OSM summit is shown under the source's own Latin name (`name:en`, else `int_name`) when its
main name is in another script, and the original stays in `altNames`. A summit whose source has
no Latin name keeps the name it has: nothing here transliterates. `npm run name:extra` asks OSM
again for just the committed summits still in another script.

## One hill, one record (`scripts/lib/tidyPlaces.ts`)

Discovery applies these rules at the end of every merge, and `npm run tidy:data` applies the same
code to the committed dataset without a network rebuild. Both are deterministic, a second run
changes nothing, and curated records are never touched.

- **A name beats no name.** An OSM node without a name used to block the named summit another
  source has at the same spot, and the name was lost. An unnamed, non-detected pin now takes the
  name (and alternate names, and source link) of the summit within 250 m; it keeps its own id,
  position and height. A summit names only its nearest unnamed pin, and none if a named record is
  already within 250 m of it.
- **The same name within 300 m is one hill.** Two non-detected records under one name
  (`nameKey`, spec 35) become one. Kept, in order: a hand-added record, one already in the
  dataset, one with a page URL, the one with more fields, the better source. It takes the fields
  it lacks and the source links, never the other's position or height. Pairs 300 m to 1 km apart
  may be two tops of one ridge: `tidy:data` lists them and merges nothing.
- **What is not a hill in India goes.** `scripts/seed/not-hills.json` lists each removed record
  by id, name and reason. It matches on both, so a node that later gets a real name returns.
  Records outside India (a hole in the density mask near Pokhara let 46 detected summits in) are
  refused by box, in the scan and here.
- **A photo credit holds no email address** (`src/lib/credit.ts`). The author field on Commons is
  free text, and one author's held their address. It is cut where the credit is built and again
  here, because a refresh carries old photos over; the name, licence and links stay.
  `validate:data` refuses an address in any credit, curated ones included, and names only the record.

**The counts only go down.** `validate:data` holds names with no Latin letters, records at or
below 0 m and same-named pairs within 300 m to the ceilings in `DEFECT_CEILINGS`, and says when
one can be lowered. Pins read live from OSM each week are left out of the first two, so a
stranger's edit cannot stop the refresh.

## Name inference v2 (`nameinfer.ts` village rule)

Ordinary villages never name a summit (they sit at the base and share names across a taluk) —
EXCEPT when the village's own name says it's a hill: "Huliyurdurga" at the base of the fort
rock IS the hill's name. Rule: plain `PPL/PPLL/PPLX` features only (never `PPLA*/PPLC` admin
seats — Chandigarh must not name a knoll), within 1 km, name ends in a hill word
(betta/gudda/konda/malai/giri/durga/garh/pahar/dongar/tekdi/dhar/tibba/kangri/…), kept whole,
never stripped. An ON-hill feature (forest/temple/pass) always outranks it.

## UI volume (spec 30's "filters do the capping", applied to 105k detected pins)

- **"Named pins only"** filter toggle (session-only, like hidden-gems) — hides `Unnamed …` pins
  from list AND map in one switch.
- Unnamed pins render **recessive** on the map (smaller, translucent, thinner halo) so named
  summits read first; selection restores full prominence.
- Existing min-relief slider + clustering + viewport culling already bound the rest.

## Safety nets (the integration's two lessons, mechanised)

- **`preserveEnrichmentByLocation`** — coordinate-based fallback (120 m) run after id-keyed
  `preserveEnrichment` in every rebake: a rescan that regenerates detected ids (spec 27 caveat)
  can no longer orphan enrichment. Occupancy spacing (≥250 m between pins) means only
  cross-generation matches are possible.
- **`scripts/check-enrichment-drift.ts`** — the weekly refresh workflow now diffs per-field
  counts (records, non-Unnamed names, bestSeason, landCover, historicalNote, hillFeatures,
  protectedArea, heritage) against committed HEAD and refuses to commit on a >2% drop. A bake
  that "succeeds" while silently stripping fields (the WorldCover poisoning incident) fails CI
  instead of shipping.

## Error-path contract (standing rule for every fetcher)

Every network source module must satisfy, WITH TESTS:

1. **Transient failure retries** — a flaky request never caches a negative result
   (the WorldCover poisoning class). Only a genuine 404 may cache "absent".
2. **Persistent failure is loud or bounded** — either the call throws (demtiles,
   peakdetect: a silently-unscored summit is worse than a dead build) or it
   degrades after a bounded retry count (worldcover: 3 strikes → "no reading").
3. **No 200-shaped errors** — Overpass reports server-side timeouts as HTTP 200
   plus a `remark` and empty elements; that must throw, never parse as "no data".
   A 2xx body that is not JSON (Overpass's XML error page) throws an `UpstreamError`
   naming the host, the status and what the page says, as a 5xx does; and when every
   Overpass endpoint fails, the error gives each one's reason, not the last one's.
4. **Sweeps prove completeness** — a build tool that pages or bands a source
   runs the cheap count query first and fails below 95% fetched
   (`assertSweepComplete`; the Wikidata page-1-of-3 bug class).
5. **A summit snapshot or the climate cache that cannot be read stops the build** — a missing, truncated or empty
   summit snapshot (`india-summits.json`, `india-extra-summits.json`, `india-detected.json`)
   throws, naming the file (`scripts/lib/snapshot.ts`). All three readers used to turn any error
   into "no summits", which drops the whole tier from the rebuilt dataset and leaves only the
   drift guard's count to notice. A record with no position, or an implausible detected one,
   is dropped and counted in the log; a file with no usable record left throws. `human-names.json` may be absent, because no name has been
   accepted yet; present and unreadable, it throws too.
   `build-climate` likewise refuses a `climate.json` it cannot read, instead of resuming from
   nothing and overwriting every banked sample. Other readers are not covered by this rule.

## Verification

Unit: Overpass/SPARQL parsers (elevation sanity, WKT lng-first order, label-less Q-ids
dropped), the Latin name shown with the original kept, extras dedupe at a true 250 m, `toListedTreks` id/source override + occupancy, village namer rule
(hill-word gate, 1 km radius, loses to on-hill features), location carryover (40 m id-shift
carries, 550 m doesn't), drift-guard counting + tolerance; `tidyPlaces.test.ts` (naming an unnamed
pin, merging and its order of preference, removals, India's borders, idempotence, credits),
`src/lib/credit.test.ts`, `tidy-data.test.ts` (dry run, second run) and the ceilings in `validate-data.test.ts`; snapshot readers refuse a missing, truncated, empty or
mis-shaped file by name (`scripts/lib/snapshot.test.ts`), and each
reader discovery uses does so itself (`scripts/sources/snapshotReaders.test.ts`); an unreadable
`climate.json` is left alone (`scripts/build-climate.test.ts`). Data: rebake counts diffed via the
drift guard itself. E2E: "Named pins only" hides unnamed rows.
