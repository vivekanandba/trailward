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
- **Given** the detail is open, **when** weather is available, **then** current conditions and
  eight days show, so the whole of the next weekend is always there. Each day is labelled
  (Today, Tomorrow, then the weekday and date) by **India's calendar**, whatever the viewer's time
  zone, and gives in words its sky, chance and amount of rain, temperatures and wind.
- **Given** a summit whose height is known, **then** the temperatures are asked for at that height
  and the card says so; rain and wind are the forecast grid's, and the card says that too.
- **When** the weather call fails, the device is offline, or the service answers with no forecast,
  **then** the card says which, and the rest of it is unaffected. A value the service leaves out
  stays out: it is never shown as clear, dry or zero.
- **Given** a person moves quickly between treks, **then** no trek ever shows another's weather.
- **Given** a card left open past midnight in India, **then** "Today" moves on and the forecast is
  asked for again; **when** a lost connection returns, a forecast that failed is asked for again.

## Interfaces & data contracts

```ts
// src/components/TrekDetail.tsx
interface TrekDetailProps {
  trek: Trek;
  origin: Origin;
  onClose(): void;
}
// src/lib/weather.ts (Open-Meteo, runtime, optional)
getWeather(lat, lng, { elevationM?, signal? }): Promise<WeatherNow>; // { tempC?, summary?, days }
// src/lib/useWeather.ts: fetching, stale answers, offline and the day change, apart from the card
useWeather(lat, lng, elevationM?): { status, weather?, today };
// status: "loading" | "ready" | "failed" | "offline" | "unavailable"
// directions helper
googleMapsDirectionsUrl(origin: Origin, trek: Trek): string;
```

## Edge cases & error states

- Image URL 404 → hide the image block, keep attribution out (no broken image).
- Weather slow → card renders immediately and says the forecast is loading; no answer in 15 s counts
  as failed.
- Missing optional fields → omit their rows entirely rather than showing "—" clutter (consistent
  rule, tested).

## Test cases (TDD checklist)

- Renders all present fields from a curated fixture; omits rows for absent fields.
- Shows attribution whenever an image is shown; never shows an image without attribution.
- `googleMapsDirectionsUrl` produces a valid maps URL with origin + destination coords.
- Discovery fixture shows the unverified badge.
- Weather: parsing, day labels and the request, against a reply captured from the service
  (`src/lib/weather.test.ts`); switching, failure, offline and midnight
  (`src/lib/useWeather.test.ts`); what the card says (`src/components/TrekDetail.test.tsx`).

## Out of scope

- Selecting a trek (→ 04 map / 05 list). Fetching photos at build (→ 02).

## Open questions

- None. (The outlook was 3 days until December 2026, which hid the weekend from Monday to Wednesday.)
