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
  zone, and gives in words its sky, chance and amount of rain, temperatures and, below 2,500 m,
  wind.
- **Given** a summit whose height is known, **then** the temperatures are asked for at that height
  and the card says so; rain and wind are the forecast grid's, and the card says that too. The
  rain % is the day's highest hourly chance, and is labelled so.
- **Given** a summit at 2,500 m or higher, or of unknown height, **then** no wind is shown and the
  card says which of the two it is; **given** a lower one, it says a summit can be far windier (see "Wind").
- **Given** current conditions, **then** they carry the time they are for, never "now"; where the
  answer has no such time, or only days, the card gives the time it was fetched. **When** the
  answer is an hour old and the card is on screen, or comes back on screen, **then** the forecast is
  asked for again; until a new answer comes, or if that request fails, the old one stays,
  and after a failure the card says it could not be refreshed.
- **Given** a forecast that failed, **then** a button asks for it again, and keyboard focus stays in the card.
- **When** the weather call fails, the device is offline, or the service answers with no forecast,
  **then** the card says which, and the rest of it is unaffected. A value the service leaves out
  stays out: it is never shown as clear, dry or zero.
- **Given** a person moves quickly between treks, **then** no trek ever shows another's weather.
- **Given** a card left open past midnight in India, **then** "Today" moves on and the forecast is
  asked for again, also after the device has slept or its clock was changed (the card reads the clock
  every minute); **when** a lost connection returns, a forecast that failed is asked for again.

## Wind

The forecast's wind is for 10 m above open ground in a grid cell. On a high summit it can read calm
in a gale: for Nanda Devi (7,816 m) on 25 December 2026 it was 5 km/h, while the same reply had
81 to 103 km/h at the 400 hPa level, still some 400 m below the top.

The cut-off comes from one check that day: 64 summits drawn at random from the dataset, eight per
height band, three forecast days each, comparing the day's highest grid wind with the highest at the
pressure level nearest the summit. Below 2,500 m the wind aloft was typically 1.5 to 2 times the
grid's and at most 41 km/h. From 2,500 to 3,000 m it was typically 3 times, and up to 76 km/h.

It is one sample of three winter days, not a safety limit: hence the warning on lower summits too.
The wind aloft is not shown instead, because we have nothing to check it against on a summit.

## Interfaces & data contracts

```ts
// src/components/TrekDetail.tsx
interface TrekDetailProps {
  trek: Trek;
  origin: Origin;
  onClose(): void;
}
// src/lib/weather.ts (Open-Meteo, runtime, optional)
getWeather(lat, lng, { elevationM?, signal? }): Promise<WeatherNow>; // { asOf?, tempC?, summary?, days }
// src/lib/useWeather.ts: fetching, stale answers, offline and the day change, apart from the card
useWeather(lat, lng, elevationM?): { status, weather?, got?, lost, today, retry };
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
