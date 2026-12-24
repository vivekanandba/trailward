# 46 — High altitude: no computed grade, no computed season

## Purpose

The site called 146 summits above 4,000 m "est. Easy", among them Tondo (6,081 m), and Kabru
(7,230 m) "Moderate". `estimateDifficulty` looks at slope and relief around the summit, so a
broad 6,000 m snow dome reads like a gentle hill. Seasons came from rainfall alone, so summits
under snow were given a "driest" season in midwinter. Both could get someone hurt.

A wrong grade is worse than none, and "Hard" would be just as made up. Above a cut-off taken from
published sources the site says it has no grade, and no season, and why.

On 2026-12-24 that covers 9,084 of 120,696 summits for the grade (168 were "Easy", 1,397
"Moderate", 7,519 "Hard") and 10,930 for the season (10,787 had one baked in).

## A. Requirements

- **R1. No computed grade from 3,500 m up.** `gradeOf` returns `high-altitude`; every surface
  shows "Not graded: high altitude". A summit whose height is not known gets no computed grade
  either, and reads "Unverified". A grade a person gave (`difficulty`) always stands.
- **R2. No computed season from 2,480 m up, north of 20°N.** The season reads "Not given: may
  depend on snow, not only rain". Rainfall is still charted, labelled as rainfall only, without
  the shaded driest stretch or the line about the present month: both would read as a season. In
  the north, an unknown height is treated as high. A season a person wrote for a curated trek always stands.
- **R3. The decision is made when a record is read**, in `src/lib/altitude.ts`, never in the
  data. `estimatedDifficulty` and `bestSeason` stay in `treks.json` as raw inputs, so a stale,
  cached or re-baked file cannot bring the claim back. No other shown surface reads them
  or works out its own: the test lists every file that names the fields or the functions behind
  them, so a new one fails until it is looked at.
- **R4. An ungraded summit is not hidden silently.** It matches no difficulty filter, so
  "My first hill" cannot offer one. While a difficulty filter is on, the list says how many such
  summits, and summits of unknown height, were left out, also when nothing is left. The legend and the region card count them
  apart, and the region sentence weighs them, so a few graded hills never read as "most of them
  easy".

## B. Why 3,500 m for the grade

- [Savioli et al., J Clin Med 2022;11(14):3937](https://pmc.ncbi.nlm.nih.gov/articles/PMC9325098)
  divides altitude into high (1,500–3,500 m), very high (3,500–5,500 m) and extreme (above
  5,500 m), and says severe altitude illness is most common in the very high band.
- The Wilderness Medical Society guideline, as
  [summarised by American Family Physician, 2020](https://www.aafp.org/pubs/afp/issues/2020/0415/p505.html),
  puts everyone at high risk who goes in one day to sleep above 3,500 m.

From that height the air alone can make any route serious, whatever its slope.

**The sources agree on 3,500 m but not on everything.** The top of the very high band is 5,500 m
in Savioli; a UIAA Medical Commission paper, seen only in a search summary, is reported to use
5,300 m. Nothing here depends on that upper line.

**What this leaves.** Altitude illness starts lower: the same sources put the first real risk near
2,500 m. Summits from 2,500 to 3,500 m keep their slope estimate, marked "est.".

## C. Why a lower, separate line for the season

Thin air has no season; snow does. So the season needs the snow line, not the illness line.
[Kulkarni et al., Annals of Glaciology 51(54), 2010](https://www.cambridge.org/core/product/FB335318F6C62B8F4C359412CCDB4541/core-reader)
mapped snow in 28 sub-basins of the Ganga and Indus over three winters, 2004/05 to 2006/07. The
lowest snow line they saw was 2,480 m (25 February 2005), and that winter it stayed below 3,000 m
from 5 January to 15 April. From 2,480 m up,
the dry winter months that rainfall recommends can be months under snow.

**Where it applies.** The study covers the central and western Himalaya. In this dataset, hills
this high lie either south of 12°N (Anamudi, Doddabetta), where it says nothing, or north of
23°N; 20°N splits the two with nothing near it. The north-eastern hills are outside the study
too: they are included out of caution, because we have no snow data there and leaving a season out
claims nothing. Three winters are only three: snow can lie lower in others.

## Considered / Not done

- **Grading high summits "Hard".** Invented: nothing we hold measures the climb.
- **Clearing the fields in the pipeline.** A cached or older file would still carry them, and the
  weekly drift guard would read the drop as lost enrichment. R3 needs neither.
- **One cut-off for both.** At 3,500 m, seasons would still be given to snowbound summits; at
  2,480 m, grades would be dropped where the sources do not ask for it.
- **GPX files and the search index** carry neither a grade nor a season, so nothing changes there.

## Verification

```sh
npx vitest run src/lib/altitude.test.ts          # R1, R2: both sides of each line; curated stands
npx vitest run scripts/high-altitude.test.ts     # R1–R3: every shipped record, its label, filter,
                                                 # stats, page and social card; who may
                                                 # name the raw fields
npx vitest run src/lib/filters.test.ts src/lib/regionStats.test.ts src/lib/voice.test.ts  # R4
npx vitest run src/components/TrekDetail.test.tsx src/components/TrekList.test.tsx  # R1, R2, R4 rendered
npx vitest run scripts/lib/contentPage.test.ts   # R2: a withheld season is not counted as given
```
