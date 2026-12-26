# 45 — Answer first, then draw the numbers

## Purpose

A person who opens a peak is asking three things: is this hill worth it, is now a good time, and
when do I leave. Trailward holds the numbers behind each answer and shows them as a column of
facts to work through. This spec sets a direction for the detail panel, the static pages and the
first screen: **say the answer in a sentence, then draw the numbers it came from.**

It works inside spec 44's five rules and adds none. D1 (never invent), D2 (a still version of
every movement), D3 (the map stays usable), D4 (a text equivalent for every visual) and D5 (the
size budget) apply to every phase below.

**How this spec grows.** As spec 44 does: a phase gets its requirements in the **same PR as its
code**. The first PR ships the three drawings as geometry and words, with **no change a visitor
can see**. Everything later is listed under "Planned" and is a direction, not a promise.

## Requirements

All three live in `src/lib/drawings.ts`: pure functions with no DOM, so the app can render them
as SVG and a static page can print the same shapes as a string. Each returns its shape **and** the
sentence that says what it shows from one call, so picture and words cannot disagree (D4). A
missing or malformed input returns nothing, or drops its mark and its clause together (D1).

- **R1 — the hill (`hillDrawing`).** An outline made from a record's `reliefM` and
  `meanSlopeDeg`.
  - Its text says what it is not: those two numbers describe the ground within 450 m of the point
    (spec 11's ring), and the outline is not the hill's real height, width or profile. Heights are
    drawn at twice their scale, and the text says that too.
  - Hills share one scale and step to a coarser one only when they do not fit, so a low hill
    looks low beside a high one. The text gives the drawing's width in km, and every hill has
    lines at a stated interval: 50 m under 100 m of relief, else 100 m, or 500 m for a tall hill at
    a coarse scale.
  - The outline is dashed below full terrain confidence (under 100 m of relief), and the text says
    why: about 20 m of it could be noise (spec 11's floor).
  - Where `prominenceProxyM` is 0, no point sampled around this one is lower, so there is no
    outline: it would put a top where the model shows none. A record without the field is drawn.
  - Below a confidence of 0.5, at a slope of 0°, or for a shape too big for every scale, there is
    no outline, only a sentence with the reason. Zero relief at zero confidence reads "shows no
    relief around this point, or had no reading here", because the record cannot tell the two
    apart.
- **R2 — the year (`yearDrawing`).** Twelve cells, January to December, shaded in one hue by mean
  rainfall, with every amount in the text.
  - Shading is relative to the wettest month at that place, so two places cannot be compared by
    eye. The text gives the amount the shading is measured against.
  - **Every drier month (spec 20) is bracketed and named,** not only the longest run. Where there
    are several runs the text lists them, then says which is the longest, or that no one is. One
    dry run reads "Drier stretch"; eleven dry months read "every month but Jul is drier".
  - A hand-entered season is bracketed separately. One that is not a single run of months ("June",
    "May–Jun, Sep") is given in words, which say it is not marked. Where a bracketed one
    and the rainfall name different months the text says which (CON-DATA-003). A season derived from
    the same rainfall is not shown as a second opinion.
  - **Where snow decides the season, no month is called drier** (spec 46). The function takes the
    record and asks `altitude.ts` itself, so a caller cannot forget or get it wrong. The rain stays,
    with a sentence saying it is not a season to go. A season a person entered is still shown
    (CON-DATA-004), and does not bring the rainfall stretch back with it.
- **R3 — the day (`dayDrawing`).** Sunrise and sunset (spec 44 R6) on a 24-hour IST bar.
  - **"Leave by" is shown only from a measured drive.** The function takes `tripDistance`'s answer
    (spec 05), and only one with `byRoad` and a drive time gets the mark. Every such drive was
    measured from `ROAD_ORIGIN`, so that is the place named, whatever the person called their
    start.
  - The text says "to finish the drive by sunrise" and that **the walk up is not counted**: no
    record holds how long it takes (spec 44, out of scope).
  - A drive too long to start the same day gets no mark. A day with no sunrise or sunset, one that
    wraps IST midnight, or an invalid time gets no drawing.
  - The times belong to the date the caller asked about, and the text does not name it. A static
    page runs no script and cannot know the day, so it must not print this drawing as "today".
- **R4 — every shipped record is checked.** A test runs the hill and the year over every record in
  `treks.json`: no broken sentence and no outline outside its box. It also checks that confidence
  is still a measure of relief alone, because the words for a dashed or missing hill blame low
  relief.

## Planned, in this order

Not requirements. Each gets its own PR, and its requirements arrive with its code.

1. **Trek panel:** the answer sentence and the three drawings in the detail panel.
2. **The owner looks at it on a phone.** Work on the later phases stops until then.
3. **Static pages:** the hill and the year.
4. **First screen and list rows.**
5. **Tappable chips and "near here".**
6. **Your peaks,** built on "Been there" (spec 44 R16).

What a phase has to deal with, found while writing the drawings:

- **Curated treks have the wrong terrain for R1.** Their relief is sampled at the trailhead or
  town, not the hill (issue #110): twelve of the 16 fall below the confidence floor, six of them at confidence 0.
  The panel must not draw a hill for a curated record until #110 lands.

**What the trek panel must check on screen,** in light and dark at phone width. No unit test here
can see any of it:

- A dry month's cell is filled at 0.1 opacity, so each cell needs an outline of its own. Both
  bracket rows must be readable.
- The 50 m lines on a low hill can be told apart, and its dashed outline can be told from them.
- The hill's full 320-unit width is shown, neither cropped nor stretched. Otherwise the "km across"
  in its text is false.
- The texts are not too long for the panel, and a screen reader gets each one once.
- No hill is drawn for a curated trek until #110 lands.
- The season line and rainfall chart caption already in the panel do not contradict the new words.
- "Leave by" names the date it is for.

## Decisions

Made in December 2026 under the owner's delegation. Any can be reversed.

- **New colour tokens arrive with the code that uses them.** An app-wide retint is a later PR,
  after the owner has looked at the trek panel.
- **No drawing relies on telling two colours apart.** Meaning is carried by position, brackets,
  dashes, outlines and words. The PR that adds a colour adds a test in this repo that asserts its
  contrast.
- **"Leave by" comes only from a measured drive with a road origin** (R3), never from a
  straight-line guess, and always says the walk up is not counted.
- **The desktop filter form stays open for now.** Spec 33 put the filters in a
  sheet on phones and left the desktop rail open; folding it would reverse that, so it waits until the owner has seen the trek panel.
- **Stop for the owner's look on a phone** once the trek panel ships.
- **Difficulty stays green, amber and red,** and the map markers gain a second encoding (issue
  #111), as its own change. The three colours fail a simulated colour-blindness check; words sit
  beside them everywhere except on the markers.
- **Curated treks split into a trailhead and a summit** (issue #110), as its own change: one point
  cannot be both where the drive ends and where the hill is measured.

## Edge cases / failure modes

- **Eleven dry months.** `bestSeasonFrom` (spec 20) calls these "Year-round (little rain)", which 72
  records carry today, in three cells whose one other month has 43 to 57 mm. The drawing says
  "every month but Jul is drier" instead: eleven months can also be under half the mean beside a
  month of 400 mm, and that is not little rain. The two wordings differ on purpose and do not
  contradict each other. "Little rain all year" is kept for twelve, which are then each under 25 mm.
- **Two dry runs of equal length.** `driestMonths` returns the first, so `seasonSentence` and the
  baked season name one of two; the drawing says no one stretch is the longest.
- **Higher ground beside the point.** Seven records with enough relief to draw have no lower ground
  around them and get a sentence. About 500 more stand less than half their relief above the lowest
  sample: the outline is as tall as the ground around the point, not as the point itself, and its
  text claims only that.
- **An invalid date.** `sunTimes` given a latitude that is not a number answers `"normal"` with
  invalid dates, and `set <= rise` is false for those, so the drawing printed `NaN:NaN`. The guard
  is written the other way round.
- **A low, wide hill at a coarse scale.** 400 m at 3° needs the coarsest scale for its width, and
  lines every 500 m left it with none. It keeps lines every 100 m.

## Out of scope / not done

- **Any change to the interface,** in the first PR.
- **A real profile of the hill.** The records hold nine samples reduced to a few numbers. Trails
  with elevation have a measured profile already (spec 14).
- **Walking time,** as in spec 44: no record carries it.

## Verification

```sh
npx vitest run src/lib/drawings.test.ts   # R1–R4, with 2,000 sparse and odd records
npx vitest run src/lib/distance.test.ts   # R3: tripDistance and the shared minutes format
npx vitest run src/lib/voice.test.ts      # the shared "a, b and c" join
```

No drawing has been seen on a screen yet: nothing renders them until the trek panel.

## Revisions

| Date       | Change                                                                                                                                                                            | Covered by         |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| 2026-12-24 | Written with R1–R4 and the decisions above. The code was written before the spec.                                                                                                 | `drawings.test.ts` |
| 2026-12-24 | Review of the PR: every drier month bracketed, not one run; the record passed in, so altitude decides the season; scale in words; no top drawn where no lower ground was sampled. | `drawings.test.ts` |
| 2026-12-24 | Second review: an entered season that is not one run of months is given in words; what the trek panel must check on screen is listed.                                             | `drawings.test.ts` |
