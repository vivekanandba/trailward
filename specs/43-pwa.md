# 43 — The PWA: provable, installable, and honest about offline

## Purpose

Trailward has shipped a manifest and a hand-written service worker since spec 00, and neither
has ever been executed by a test. No spec describes them, no unit test touches them, no e2e
loads the manifest — and `src/main.tsx`, which holds the registration, is one of only two
files excluded from coverage. After specs 39–42 made the build tools, the sources and the
delivery path provable, this is the one subsystem where a regression is silent.

It is also the subsystem a user notices first: an installed app that opens blank offline is
worse than no app at all.

## A. What the worker does, and why

Unchanged from the existing design, recorded here because it was never written down:

| Request           | Strategy                     | Why                                                                                                                                                     |
| ----------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Navigations       | network-first → cached shell | a deploy propagates on the next online visit; the app still opens at a signal-less trailhead                                                            |
| Hashed `assets/*` | cache-first                  | the hash makes them immutable                                                                                                                           |
| `data/**`         | stale-while-revalidate       | filenames are **stable** and the weekly cron rewrites them in place, so cache-first would pin the first visit's dataset forever                         |
| the app ROOT only | becomes the offline shell    | caching _every_ navigation made a generated trek page the shell, and a trek page references no bundled assets — so the next prune deleted the whole app |
| `version.json`    | network-first                | it exists to say which build is live; a cached one answers the wrong question                                                                           |
| Cross-origin      | untouched                    | see §D                                                                                                                                                  |

## B. The update path

A worker must **not** call `skipWaiting()` here. The activate handler prunes hashed assets the
current shell no longer references, so a worker that takes over immediately prunes assets a
page still running may need — offline, that is a dead app rather than a re-fetch.

An earlier draft of this spec justified it with "the app lazy-loads the command palette". **That
was wrong** when it was written: the palette is imported statically and there were no lazy chunks
then. The exposure was the `.woff2` files, which are referenced from the CSS and not the HTML —
and, until the fix below, _everything_, because any navigation could become the cached shell.

There is a lazy chunk now, the trek panel (spec 06). The build names every on-demand file in the
shell, in `<meta name="trailward-on-demand">`, so the scan that precaches and prunes sees it: a
trek opens offline even if none was opened online, and an old tab keeps its own chunk in the
cache for as long as its worker lives.

So: a new worker **waits**, the page notices one is waiting and offers to reload, and the swap
happens on the user's terms. The old page keeps the cache that matches it for as long as it
lives.

### Which deploys make a new worker

A browser finds an update by comparing `sw.js` byte for byte. Until 2026-12-24 the file was
served exactly as committed, so an ordinary deploy changed nothing in it: no update was found,
nobody was prompted, and the prune in `activate` never ran again after the first visit.

The build now stamps one **build id** into `dist/sw.js` (`const BUILD`) and into the shell
(`<meta name="trailward-build">`). It is a hash of the hashed asset URLs the shell references,
so the same code always gives the same id. The build fails if either file cannot be stamped.

The id is not part of the cache name. A cache per build would delete every cached trek cell on
each deploy, which is what an offline reader most needs to keep.

### Who is prompted

| Situation                                      | Prompt | Why                                                                                                            |
| ---------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------- |
| First visit                                    | no     | the first worker also passes through `waiting`; with no active worker there is nothing to update from          |
| Weekly data deploy                             | no     | the id and `sw.js` are unchanged; cells refresh in the background and show on the next load (§A)               |
| Site opened after a code deploy                | no     | navigations are network-first, so the page is already the new build; the worker's id equals the page's         |
| Tab left open on the old build across a deploy | yes    | the ids differ, so Reload brings something new; seen when the browser next checks `sw.js`, or another tab does |
| Waiting worker does not give its id in 3 s     | yes    | we cannot tell, and an unneeded reload costs less than an update nobody hears about                            |

A page can also be ahead of the waiting worker: refresh after one deploy, and again after the
next, and the first deploy's worker is still waiting. The ids differ, but there is nothing to
offer. So before prompting, the page asks the live site for a newer worker and leaves the
question to that one if there is. If it cannot ask, or the newer worker fails to install, it says
nothing and asks again when the browser is back online, or on the next visit. A banner already showing is withdrawn when a worker of the page's own build arrives.

A worker that is not offered takes over once every tab on the old one has closed, and prunes
then. A change to `sw.js` alone also arrives that way, without a prompt: reloading would show
the reader nothing different. A change to `index.html` alone, with no asset change, reaches
people on their next visit and does not prompt an open tab. `climate.json` is bundled into the
app, so a hand-run climate rebuild counts as a code change; the weekly refresh does not touch it.

### A shell is never stored without its assets

One cache serves the worker in charge and the one being installed. The shell is stored **last**,
once every asset it references is held, both at install and when a visit brings a newer shell.
If the signal drops half way, the old shell and its assets stay and the app still opens
offline.

The browser's own HTTP cache is a second place a shell can be held. Pages lets it be reused for
ten minutes, and it answers offline, with a shell whose assets the worker may not have. So the
install neither reads nor writes it (`no-store`), and opening the app checks with the site
rather than taking that copy (`no-cache`). The cost is one small request, usually a 304, on an
open within ten minutes of the last, which used to need none. Trek pages reference no assets
and are left to the HTTP cache.

## C. Installability

The manifest must carry a stable `id` — without one, identity derives from `start_url`, and
changing that later produces a second installed app rather than an update. Every icon the
manifest names must exist: a manifest that promises an icon which 404s is an install dialog
with a broken image, and nothing checked this.

**Not yet implemented — phase 2.** The app should offer its own install control rather than
relying on the browser's heuristics, hidden once `display-mode: standalone` matches, and the
manifest should carry `screenshots` for a richer Android install dialog.

## D. Offline, and its honest limit — **not yet implemented, phase 3**

Recorded here as the agreed design; none of it is in the code today. What ships now is the
opportunistic caching in §A plus a precached cell index, so a first visit leaves something
usable behind.

Downloading an area caches **our data** — the cells for the current radius — and not the
basemap. Tiles come from CARTO and OpenTopoMap, whose usage policies exist to forbid exactly
the bulk pyramid fetch that "download the map" would mean. This project already declines to
fetch AllTrails and Google Maps on those grounds (spec 02); the same standard applies to a
provider that is generously serving us tiles for free.

So offline gives the full trek list, every detail, search, and correctly positioned pins on an
empty canvas. Tiles already viewed remain in the browser's own cache. **The UI says this
plainly** rather than letting someone discover it on a hill (CON-DATA-001: state what is
known, do not let an absence read as a promise).

A deliberately downloaded area lives in its **own cache**, because the activate handler deletes
every cache but the current one — an area downloaded before a deploy must survive it.

## Edge cases & error states

- The prune must do **nothing** when it cannot see a shell that references anything. An empty
  live set means a missing or unreadable shell, and pruning on that basis deletes the entire
  app — offline, a blank screen.
- The precached cell index must be verified to be JSON. A static host answers an unknown path
  with the SPA shell (200 `text/html`), so a drifted path would otherwise store HTML under a
  `.json` URL and an offline first visit would get a 200 that `JSON.parse` rejects.
- The page reloads on `controllerchange` **only when it asked for the swap**. Keying it on
  "was a controller present at startup" is broken: a first install's `clients.claim()` fires
  `controllerchange` too, and a one-shot guard spent there leaves the real update unable to
  reload for the life of that page.
- _(phase 3)_ A quota error mid-download leaves a **partial** area, and it must report as
  partial. An area that says "ready" and is not is the failure that feature exists to prevent.
- _(phase 3)_ Storage usage is read from `navigator.storage.estimate()`, not from our own
  arithmetic — our sum is what we asked for, not what the browser kept.
- A worker that fails to register (unsupported, blocked, private mode) degrades to a normal
  web app. It must never block first paint.
- `dev` must never register a worker; a stale cache in development wastes hours.

## Test cases (TDD checklist)

Exercised in the **`static`** Playwright project, against a real production build under
`vite preview` — a service worker cannot be tested honestly against the dev server:

- the manifest parses, and **every icon URL it names returns 200**;
- the worker reaches `activated`, and `dev` registers none;
- **offline reload renders the app** — load, go offline, reload;
- a `data/` cell viewed online is served offline from cache;
- `version.json` is _not_ served from cache after it changes;
- a trek opens offline when its panel was never loaded online (`e2e/panel-static.spec.ts`; which
  files the shell names is unit-tested in `scripts/lib/lazyChunks.test.ts`);
- a first-time visitor sees no update prompt, at any moment of the visit;
- the served `sw.js` and the page carry the same build id;
- with an update waiting, a page already on that build is not prompted, and a page from an older
  build is, and Reload brings the new one;
- across real successive deploys (`e2e/helpers/deploys.ts`), a page on the newest build is not
  prompted while an older update waits, and neither an update that fails half way nor a visit
  whose new assets never arrive stops the app opening offline, under the same `max-age` as Pages.

  The worker's **policy** is unit-tested by loading the real `public/sw.js` into a fake
  `ServiceWorkerGlobalScope` and driving its handlers. That is not belt-and-braces: review
  proved that re-adding `skipWaiting()` — reverting the one change §B is about — and deleting
  the `SKIP_WAITING` handler were both invisible to the browser-level gate, because the
  page-side test asserts only that we _post_ the message and nothing asserted the worker acts on
  it (CON-COV-003 from one side only). Asserted there: no `skipWaiting` on install, `skipWaiting`
  on the message and only that message, `claim` on activate, root-only shell caching, prune
  keeps CSS-referenced fonts, prune does nothing on an empty live set, `version.json` untouched,
  cross-origin untouched, the shell stored only after its assets.

The prompt's decision table (§B) is unit-tested in `src/lib/serviceWorker.test.ts`, and the
stamp, including that a changed summit count leaves the id alone, in
`scripts/lib/swStamp.test.ts`.

_(phase 3)_ Unit-tested as pure functions, outside the worker: which cells a radius needs, the
size estimate, the budget cap, and the partial-on-quota outcome.

## Out of scope

Caching basemap tiles (§D). Background sync. Push notifications. A worker build plugin — the
worker is ~200 lines of deliberate policy and a plugin would hide it.
