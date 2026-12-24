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

### The panel's code arrives on demand

The panel brings the nationwide rainfall table with it, so its code is not part of the first
paint (spec 44 R2). `TrekDetailOnDemand` stands in for it:

- It is fetched before it is needed: at once for a link straight to a trek (`?sel=`), otherwise
  when the loaded page goes idle or at the first pointer or key event. Once it is here a trek
  opens with no loading state at all.
- **Given** it has not arrived, **when** a trek opens, **then** the dialog already has its name,
  its focus and a working Close button, "Loading the details…" is announced, and the title and
  Close button do not move when the rest fills in.
- **Given** it cannot load (offline, or an old tab whose chunk a deploy removed), **then** the
  panel says so and offers **Reload the page**. The app never reloads by itself, which could
  loop; the address names the trek, so a reload comes back to it. There is no "Try again":
  Chromium remembers a failed `import()` for the life of the page (seen in the real build,
  2026-12-24), so the button could not work.
- Focus on a button that the arriving panel replaces moves to the dialog; focus elsewhere is
  left alone.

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
- Weather: success fills conditions; mocked failure leaves the card intact (no throw).
- On demand: `src/lib/trekDetailChunk.test.ts` (one fetch, a failure is not remembered, when it
  preloads), `src/components/TrekDetailOnDemand.test.tsx` (loading, failure, focus) and,
  against the real build, `e2e/panel-static.spec.ts` (offline, a missing chunk, a held one).

## Out of scope

- Selecting a trek (→ 04 map / 05 list). Fetching photos at build (→ 02).

## Open questions

- Show a 3-day outlook or just "current + today"? (Lean: current + 3-day mini-row.)
