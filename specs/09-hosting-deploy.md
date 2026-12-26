# 09 — Hosting & Deploy

## Purpose

Ship Trailward to **GitHub Pages** for free, with a CI pipeline that **only publishes when data
validates and all tests pass**.

## User stories

- As the **maintainer**, I want `git push` to deploy automatically when everything is green.
- As the **maintainer**, I want broken data or failing tests to **block** publishing.
- As a **friend**, I want a simple public URL that works on my phone.

## Acceptance criteria

- **Given** a push to `main`, **when** CI runs, **then** jobs `quality`, `validate-data`, `test`
  (typecheck + unit with coverage), `e2e` and `e2e-static` run; the `build` + `deploy` jobs run
  **only if all five pass**, and `verify-deploy` then reads the live site back.
- **Given** a push while a deploy is running, **then** the new run waits and the running one
  finishes, its `verify-deploy` included (`cancel-in-progress: false`, CON-PROC-017). On 2026-11-13
  run 43517791258 published the site and was cancelled 13 s later, before it was read back. An
  older run still waiting is dropped by GitHub; the newer one contains its commits.
- **Given** the deploy workflow, **then** only the `deploy` job holds `pages: write` and
  `id-token: write`; the jobs that run `npm ci` and tests hold `contents: read` (`build` also
  `pages: read`, for `configure-pages`).
- **Given** a run on `main` in which any job failed, **then** `report-failure` opens, or comments
  on, the one issue "Deploy to GitHub Pages is failing", and the next good deploy closes it
  (spec 10). The refresh and name suggestions dispatch this workflow as the bot, so nobody was
  told when a deploy of their data went red.
- **Given** a deploy cancelled after it started (a person, or a runner lost), **then** it is
  reported, saying it was cancelled: the site may be published but unread, or not published. A run
  dropped while **waiting** is not a problem and reports nothing, because none of its jobs start,
  the reporter included. So the reporter's `if` is `always()`, which is right only while deploys
  queue: with `cancel-in-progress: true` every superseded deploy would raise a false alarm, and
  one test pins the two together. (Six sibling-repo deploys dropped while waiting, 2026-10 to
  2026-12, each show 0 jobs; none of those workflows has an `always()` job, so that it never
  starts one is GitHub's design, not something seen here.)
- **Given** the build, **when** assets are emitted, **then** Vite `base: '/trailward/'` makes JS,
  CSS, and Leaflet marker images resolve at `https://<user>.github.io/trailward/`.
- **Given** a deep link is refreshed on Pages, **when** there's no server route, **then** the app
  still loads (hash routing or `404.html` fallback) — no hard 404.
- **Given** a maintainer adds a custom domain later, **when** `base` is set to `'/'`, **then** the
  app works at the domain root.

- **Given** any page of the site, **when** the browser requests something from another site,
  **then** it sends only our origin, never the path or query: every page carries
  `<meta name="referrer" content="strict-origin-when-cross-origin">` before its first resource.
  GitHub Pages cannot send headers (CON-SEC-004). It is not `no-referrer`, because the
  OpenStreetMap services ask callers to identify themselves. `X-Content-Type-Options` has no meta
  equivalent, and there is no Content-Security-Policy yet.

## Interfaces & data contracts

- `.github/workflows/deploy.yml`:
  - `validate-data`: `npm ci && npm run validate:data`
  - `quality`: `npm ci`, `npm run check:constitution` (spec 39), `npm run lint`, `npm run format:check`
  - `test`: `npm ci && npm run typecheck && npm run coverage` (the coverage floors gate here)
  - `e2e`: `npm ci`, the shared Playwright setup action, then `npm run e2e:app` (both Chromium-based projects: desktop + Pixel-7 mobile; includes the spec-33 visual diffs; `test-results/` uploaded as an artifact on every outcome)
  - `e2e-static`: the same setup, then `npm run e2e:static` against the production build (spec 42 §E)
  - `build`: `needs: [quality, validate-data, test, e2e, e2e-static]` → `npm run build` → upload Pages artifact
  - `deploy`: `needs: build` → `actions/deploy-pages`
  - `verify-deploy`: `needs: deploy` → `npm run check:deploy -- --sha "$GITHUB_SHA" --previous …`, which reads the live site back (spec 42)
  - `report-failure`: `needs` every job above → `report-failure.yml` with `failure` if any failed (a
    failed gate leaves `verify-deploy` skipped, so its result alone is not the run's)
- Pages source = **GitHub Actions** (set once in repo Settings → Pages).

## Edge cases & error states

- e2e flakiness → Playwright `retries: 1` with `failOnFlakyTests` in CI: a test that passes only on retry fails the run (CON-VER-008), so a flake blocks the deploy rather than hiding in it.
- A red pipeline leaves the previously deployed site live (no partial publish).
- Forks/PRs don't deploy (deploy only on `main` / dispatch).

## Test cases (TDD checklist)

- Local `npm run build` produces `dist/` with asset URLs under `/trailward/` (assert in build
  output / a small script test).
- Deep-link/refresh handling verified by an e2e test (navigate to a filtered URL, reload, app
  loads).
- `scripts/workflows.test.ts` → "workflow hygiene": the deploy queues, only `deploy` may publish,
  and `visual-baselines.yml` (which has no failure reporter) can only be started by a person,
  whom GitHub emails.
- Workflow lints/parses (actionlint optional) and job `needs` wiring matches this spec.

- `scripts/lib/referrerPolicy.test.ts`: the policy on the app, the 404 page, a trek page and a
  content page.

## Out of scope

- The refresh cron (→ 10). DNS/custom-domain purchase.

## Open questions

- Hash routing vs. `404.html` SPA fallback — pick one (lean: hash routing, simplest on Pages).
- Keep e2e as a hard deploy gate, or make it advisory to avoid flaky blocks? (Lean: hard gate, low
  flakiness expected for this app.)
