# 47 — A suggested name is checked, not approved

> Extends spec 29, which publishes community peak names, and spec 28 §C, which asks for them.

## Problem

Until now a suggestion was published if its pin existed and its text was 3–60 characters long.
Nobody checked that the hill is called that. The owner decided (2026-12-24) that suggestions must
not wait for his approval, because he does not know all the peaks either; they must be checked
automatically against facts available online.

The same job also had these faults, found by reading it:

- It repeated its "can't be applied" comment on every weekly run.
- It read one page of issues, and counted pull requests among them.
- It found suggestions only by the `name-suggestion` label. The repo has no such label, and a
  form cannot add a label that does not exist, so a suggestion sent from the app would never have
  been seen. No community name has been applied so far.
- It repeated the pin id from the issue unquoted, so an issue could make the bot mention people or
  post markup.

## A. What text can be a name

`nameTextError` (`scripts/lib/nameMatch.ts`), after quotes, dashes, spaces and compatibility
characters are settled by `tidyName`:

- 3–60 characters, at least three letters, not starting "Unnamed".
- Letters of **one** script, Latin or one Indian script. A Cyrillic "а" cannot pass for a Latin
  "a".
- Besides letters: digits, spaces, hyphens, apostrophes, and a full stop followed by a space. No
  markup, mention, link or hidden character can be written with these.

## B. When two names are the same

`sameName` compares folded spellings: accents, doubled letters, aspiration (`th`/`t`), `w`/`v`,
`ee`/`i`, `sh`/`s` and a final `a` do not matter, and Indian scripts are romanised first.

- **Consonants must agree exactly.** Only vowels may differ, by one letter in a name of six or
  more and two in a name of ten or more.
- The word for "hill" may be missing or in English on one side ("Nandi Hills" is "Nandi Betta"),
  but two different local words are two names: "Nandi Betta" is not "Nandi Durga".
- A name that is nothing but the word for "hill" matches only itself and disputes nothing.

## C. Which records count

Records are read within 1 km of the pin. One that has the name counts only if **all** hold:

| Test      | Rule                                                                                            |
| --------- | ----------------------------------------------------------------------------------------------- |
| Type      | A peak, hill, mountain or volcano, or a fort. A village, lake or forest never counts.           |
| Distance  | Within 400 m, the distance at which detection already treats two summits as one (spec 27).      |
| Height    | If the record has one, within 100 m or 3 % of the pin's. Beyond 200 m the record must have one. |
| Neighbour | No other detected summit is nearer to the record than this pin.                                 |
| Age       | An OpenStreetMap or Wikidata entry has stood unchanged for 30 days.                             |

### Sources

| Source              | Licence   | How                                                                |
| ------------------- | --------- | ------------------------------------------------------------------ |
| OpenStreetMap       | ODbL      | Overpass; `name`, `alt_name`, `old_name` …, in any language        |
| Wikidata            | CC0       | Its own API; labels, aliases and article titles                    |
| Wikipedia (English) | CC BY-SA  | Its own API; finds articles, which are read as their Wikidata item |
| GeoNames            | CC BY 4.0 | The snapshot in the repo (spec 16)                                 |

Wikidata and Wikipedia are linked and copied from one another, so together they are **one**
source, never two that agree. Only facts (a name, a link, a date) are kept from any of them.

Nominatim is not used: it serves the same OpenStreetMap data as Overpass. Survey of India maps
would be the best independent source, but no free, no-key service for their names was found.

### OpenStreetMap is written by the public

So is Wikidata. The person who suggests a name can also add it there, so agreement with one of
them is not proof. Requiring two sources would be stronger but would publish almost nothing: few
small Indian hills are in even one. **Decision: one settled record is enough.** The 30 days give
other mappers time to correct an invented name, any change restarts them, and the map says where
the name came from. What this does not stop is a false entry nobody notices for 30 days.

## D. The five answers

| Answer          | When                                                   | What happens                                                                                       |
| --------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Corroborated    | A record counts, and none disputes it                  | Published, with each record's link and the date it was checked, in `human-names.json` and the trek |
| Contradicted    | A summit record at the same spot has a different name  | Not published. The comment shows both names and their links                                        |
| Too new         | The name is on record, but changed in the last 30 days | Not published yet. The comment says why                                                            |
| Not found       | Every source answered and no record counts             | Not published. The comment says which records came close and what would help                       |
| Could not check | A source did not answer                                | Nothing is said on the issue; the next run tries again. The run logs a warning                     |

- A different name is "at the same spot" when its record is no more than 50 m farther out than
  the one that matches, or, when none matches, within 200 m. A fort's name disputes nothing:
  forts often have a name of their own.
- **A source that is down is never read as one that has nothing.** With one source silent, even a
  name found elsewhere waits, because the silent source might dispute it. A dispute already found
  stands.
- Nothing is sent to the owner. Issues stay open and are checked again each week.
- When two suggestions name one pin, the latest **corroborated** one stands (spec 29).

## E. The issue is hostile input

- **A link is never fetched.** `linkedIds` takes only the record's id from OpenStreetMap, Wikidata
  and Wikipedia links, at most three of each, and looks it up at the source's fixed address. A
  linked record must pass the same tests as any other, so a link to a hill elsewhere proves
  nothing.
- Text from the issue or a source is put in a code span, without backticks or control characters.
- **The same answer is posted once.** Each comment carries a hidden mark of its text, trusted only
  on the bot's own comments, so a new comment appears only when the answer changes.
- All pages of issues are read and pull requests are skipped. A suggestion is known by its label
  or by the form's headings.
- Lookups stop being started after 15 minutes. A longer queue starts at a different issue each
  week, so none is always last.

## F. Names already on the map

`npm run check:names` runs the same check and only prints. It never removes a name.

Run on 2026-12-24:

- **Community names: 0**, so there were none to check.
- **Inferred names** (spec 28, shown as "unverified"): 25 of the 3,202 were checked,
  spread over the list, and most of those a source did not answer for were tried again. These
  names come from GeoNames, so a GeoNames match alone would only repeat them.

  | Answer          | Names | Which                                                                    |
  | --------------- | ----- | ------------------------------------------------------------------------ |
  | Corroborated    | 1     | Chanjwāra Dhār, by OpenStreetMap as well as GeoNames                     |
  | Contradicted    | 1     | Machhakunti Zamīndāri: GeoNames has the hill Sūji Konda (10781064) there |
  | Not found       | 19    | Such as Kotri and Rājgarh                                                |
  | Could not check | 4     | Dungagarh, Sarman Dhār, Bilawar, Siribalukota: a source did not answer   |

  So most inferred names would not pass as a suggestion. They keep their "unverified" label.

## Verification

- `scripts/lib/nameMatch.test.ts` — A and B, with labels as their sources spell them.
- `scripts/sources/namecheck.test.ts` — C, D and the link rules, on answers captured from the live
  services for Savandurga (`scripts/fixtures/name-sources-savandurga.json`).
- `scripts/apply-name-issues.test.ts` — what each answer does to the issue, once-only comments,
  pages, missing labels, quoting, the time limit.
- `scripts/check-names.test.ts` — the report.
- `scripts/discover-precompute.test.ts` — the evidence links survive regeneration.

Not verified: the job against a real issue, because there are none.
