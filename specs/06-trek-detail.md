# 06 — Trek Detail

## Purpose

Show everything needed to plan a trek when one is selected: the facts, a photo, optional live
weather, directions, and the sources behind the data.

## User stories

- As a **planner**, I want distance, difficulty, elevation, duration, best season, permit/fee, and
  a directions link in one place.
- As a **skeptic**, I want to see where the data came from and whether it's verified.
- As a **day-tripper**, I want current weather at the trek before I commit.

## Acceptance criteria

- **Given** a selected trek, **when** the detail opens, **then** it shows name, type badges,
  difficulty, distance + drive time from the **current origin**, elevation, trail length/duration,
  best season, permit + fee, night-trek flag, highlights, nearest town. A high summit without
  a curated value says it has no grade or season, and why (spec 46).
- **Given** a curated trek with an image, **when** shown, **then** the photo renders **with its
  attribution** visible.
- **Given** a trek, **when** shown, **then** a "Directions" link opens Google Maps routing from
  the origin to the trek coordinates, and a "Sources" list links each source URL.
- **Given** a discovery trek, **when** shown, **then** a "community / unverified" badge is present
  and absent fields are gracefully omitted (no empty rows).
- **Given** the detail is open, **when** weather is available, **then** current conditions + a
  short outlook show; **when** the weather call fails, **then** the rest of the card is unaffected.
- **Given** a photo hosted by Wikimedia, **when** it is shown anywhere, **then** the browser is
  asked for a rendition near its shown size, and the attribution is unchanged. A list or gallery
  thumb never loads the original, even when its rendition is refused.

## Photo renditions

The dataset stores the URL its source gave, often a multi-megabyte original. On 2026-12-24 a first
visit downloaded about 15.7 MB of photos to fill 40 px list thumbs; all 18
photos in that list were 19.4 MB as originals and are 108 KB at 120 px. `src/lib/photo.ts` rewrites the
URL when it is rendered, so records already baked benefit and the data keeps the source's URL.

| Where                                  | Widths asked for          |
| -------------------------------------- | ------------------------- |
| List thumb, 40 px (`TrekList`)         | 120                       |
| Gallery thumb, 56 px (`TrekDetail`)    | 250                       |
| Panel photo (`TrekDetail`)             | 500, 960 (`srcset`)       |
| Static trek page (`trekPage.ts`, → 35) | 500, 960, 1280 (`srcset`) |

- **Only permitted widths.** Wikimedia serves other sites 20, 40, 60, 120, 250, 330, 500, 960,
  1280, 1920 and 3840 px, and refuses the rest
  ([Common thumbnail sizes](https://www.mediawiki.org/wiki/Common_thumbnail_sizes)); a request is
  rounded up to one of them. Hotlinking is allowed, though not generally recommended
  ([Commons](https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia/technical)).
- **Every shape the data holds**: originals and thumbs on `upload.` and `thumb.wikimedia.org`, and
  `Special:FilePath` links. SVG and TIFF renditions are the PNG and JPEG Wikimedia makes. An
  original narrower than the width asked for comes back at its own size.
- **Anything else is left alone**: other hosts, and paths that are not certain to have renditions.
- **When a rendition fails.** A list or gallery thumb shows nothing, as if there were no photo: a
  list of originals is the megabytes this section exists to avoid. The panel and the static page
  show one photo, so they try the original once; if that fails too, the photo and its credit go,
  with the space held for them. On a static page this is a constant inline `onerror`, the page's
  only script; without JavaScript a failed photo leaves its empty box.
- **Space is held before the photo loads.** The app's boxes have fixed sizes. A static page reserves
  4:3, the commonest shape in the data, until the photo's own shape is known; a photo of another
  shape still shifts what is below it, because the data does not record dimensions.
- **Guard.** `e2e/photos.spec.ts` charges each photo of a first visit a measured ceiling for its
  width, without the live network, and fails over 1 MB or on any
  photo URL, from any host, that is not a rendition.

## Interfaces & data contracts

```ts
// src/components/TrekDetail.tsx
interface TrekDetailProps {
  trek: Trek;
  origin: Origin;
  onClose(): void;
}
// src/lib/weather.ts (Open-Meteo, runtime, optional)
getWeather(lat: number, lng: number): Promise<WeatherNow>; // { tempC, code, summary, next3d }
// directions helper
googleMapsDirectionsUrl(origin: Origin, trek: Trek): string;
```

## Edge cases & error states

- Image URL 404 → hide the image block, keep attribution out (no broken image).
- Weather unavailable/slow → card renders immediately; weather fills in or shows "unavailable".
- Missing optional fields → omit their rows entirely rather than showing "—" clutter (consistent
  rule, tested).

## Test cases (TDD checklist)

- Renders all present fields from a curated fixture; omits rows for absent fields.
- Shows attribution whenever an image is shown; never shows an image without attribution.
- `googleMapsDirectionsUrl` produces a valid maps URL with origin + destination coords.
- Discovery fixture shows the unverified badge.
- `src/lib/photo.test.ts`: every URL shape, permitted widths only, other URLs unchanged.
- `src/components/Photo.test.tsx`: `srcset`, one fallback for a large photo and none for a thumb,
  then nothing.
- `e2e/photos.spec.ts`: the first-visit guard, and the static page's photo in a browser: the
  fallback, and two requests at most before the space closes.
- Weather: success fills conditions; mocked failure leaves the card intact (no throw).

## Out of scope

- Selecting a trek (→ 04 map / 05 list). Fetching photos at build (→ 02).

## Open questions

- Show a 3-day outlook or just "current + today"? (Lean: current + 3-day mini-row.)
