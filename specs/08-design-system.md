# 08 — Design System

## Purpose

Give Trailward a distinctive, production-grade look (not generic-AI) and a small, consistent set of
UI primitives, applied via the `frontend-design` skill. This spec defines the design contract the
polish phase must satisfy.

## User stories

- As a **visitor**, I want the app to feel crafted and trustworthy, and to be fully usable on my
  phone.
- As a **developer**, I want a documented palette, type scale, and component set so the UI stays
  consistent as it grows.

## Acceptance criteria

- **Given** the app, **when** viewed, **then** it uses the defined palette and type scale (no
  default/unstyled look) and difficulty colors are consistent between markers, badges, and detail.
- **Given** a phone viewport (≤ 414 px), **when** used, **then** the map stays usable and
  filters/detail collapse into accessible panels/sheets (no horizontal scroll, tap targets ≥ 44px).
- **Given** interactive elements, **when** focused/hovered, **then** there are clear focus rings
  and hover states; color contrast meets WCAG AA for text.
- **Given** difficulty, **then** Easy/Moderate/Hard map to a fixed trio of colors used
  everywhere. Color is never the only cue: the trio is not separable under red-green color
  blindness (issue #111), so each use also carries the word or, on the map, a shape (→ 04). The
  difficulty bar above the list is followed by its counts in words.

## Interfaces & data contracts

- **Palette** (Tailwind theme tokens): a nature-leaning primary (`trail`), neutrals, and a fixed
  difficulty triad — finalized during polish, recorded here as tokens + hex.
- **Type scale:** display / h1 / h2 / body / caption with a single heading + body font pairing.
- **Fonts cover the names we show.** Inter (body) and Bricolage Grotesque (display) are
  self-hosted fontsource 5.3.0 builds in two subsets each, `latin` and `latin-ext`, declared
  with fontsource's own `unicode-range`, so the extended files are fetched only when a name on
  screen needs them. The display stack is Bricolage, then Inter, then the system: Bricolage's
  `latin-ext` lacks the dot-below letters of Indic transliteration (ṭ ṇ ḍ ṣ ṛ, checked with
  fontTools), and a heading borrows them from the body face rather than a system font. Indic and
  other scripts fall back to the system by design; no Latin face carries them.
- **The static pages use the same type.** `build-pages` finds Inter's two hashed woff2 files in
  `dist/assets` after the app build and declares them on every trek and content page, with the
  same ranges (`scripts/lib/pageFonts.ts`; a test asserts the ranges equal the app's). A build
  without them refuses before writing anything. The pages had used `system-ui`, which renders
  differently on every machine: the static screenshot differed by 23% between the fleet VM and
  the CI runner.
- **Components:** `Badge` (difficulty/type/verified), `Card` (trek), `Panel`/`Sheet` (filters,
  detail), `Slider`, `SearchInput`, `Button`. Each documented with states.
- **Layout:** desktop = map + left filter rail + right detail; mobile = full-map with bottom
  sheet for list/filters/detail.
  The latin-ext ranges also take the combining marks the files carry (U+0300–0301, U+0303–0304,
  U+0308–0309, U+0323), so a tilde over ā ("Ḍā̃ḍā", six names) stays in the app's type. U+0307
  (dot above, one name) is in none of the files and falls back by necessity.

## Edge cases & error states

- Long trek names wrap without breaking layout.
- Empty/error/loading states have designed treatments (not raw text).
- Dark map tiles vs. light UI — ensure marker/badge contrast on both.

## Test cases (TDD checklist)

- Playwright visual/responsive checks at desktop + mobile breakpoints (no overflow; key controls
  reachable).
- Difficulty token usage is centralized (a single source maps difficulty → color), asserted by a
  unit test so markers/badges can't drift.
- Axe/contrast smoke check on the main view (no critical violations).

- `src/fonts.test.ts`: each family has a `latin` and a `latin-ext` face whose file exists and
  which declares a range; every Latin Extended letter in any trek name lies inside an Inter
  range; the display stack is Bricolage then Inter.
- `scripts/lib/pageFonts.test.ts`: both Inter faces at their hashed paths, latin not confused
  with latin-ext, refusal when either is missing, ranges equal to `index.css`.
  `scripts/build-pages.test.ts`: trek, content and data pages declare them; the build refuses
  before writing without them.
- **Defect fixed (spec 44 register row 18):** the bundled fonts were `latin` only, so 1,944 of
  the 3,886 page names rendered ā, ī or ū in a fallback font mid-word.

## Out of scope

- Final pixel mockups (produced during polish, optionally via Figma). Brand/logo work beyond a
  simple wordmark.

## Open questions

- Want a custom domain + wordmark/logo, or is the text wordmark "Trailward" enough for v1?
- Any color preferences, or shall I derive a trail/forest palette during polish?
