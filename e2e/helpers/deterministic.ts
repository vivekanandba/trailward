/**
 * Deterministic rendering for the visual suite (spec 33). Screenshots must
 * not depend on live third parties: basemap tiles are served from committed
 * flat PNGs (masking the tile pane instead would blind the suite to exactly
 * the layers the UI overhaul changed — pins, clusters, halo, legend), weather
 * is a fixed payload, and the lazy-enrichment endpoints return nothing. Nor may
 * they depend on this repo's own data, which a weekly job rewrites: the records,
 * the rainfall and the clock are fixtures too (fixtures/visual, spec 42 §C).
 * The smoke suite stubs tiles too (CON-VER-008). It used to stay unstubbed on
 * the grounds that it "asserts real tile URLs" — but `route.fulfill` replaces
 * the response and leaves the request URL alone, so `img.src` still carries
 * the real host those assertions read. What the live fetch actually bought was
 * a dependency on a third-party CDN under parallel load, which made the suite
 * fail on a different test each run.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page } from "@playwright/test";
import { cellKeyFor } from "../../src/lib/cells";
import type { Trek } from "../../src/lib/trek";

const here = dirname(fileURLToPath(import.meta.url));
const lightTile = readFileSync(resolve(here, "../fixtures/tile-light.png"));
const darkTile = readFileSync(resolve(here, "../fixtures/tile-dark.png"));

export async function stubTiles(page: Page): Promise<void> {
  await page.route(/tile\.opentopomap\.org/, (route) =>
    route.fulfill({ contentType: "image/png", body: lightTile }),
  );
  await page.route(/basemaps\.cartocdn\.com/, (route) =>
    route.fulfill({
      contentType: "image/png",
      body: route.request().url().includes("dark_all") ? darkTile : lightTile,
    }),
  );
}

/**
 * Article photos on the static trek pages come from upload.wikimedia.org. The
 * trek-page screenshot once caught a sliver of one and later the whole photo,
 * a 23% difference from the network alone (CON-VER-008): serve a committed
 * flat image instead, so the layout is captured and the remote photo is not.
 */
export async function stubPhotos(page: Page): Promise<void> {
  await page.route(/upload\.wikimedia\.org/, (route) =>
    route.fulfill({ contentType: "image/png", body: lightTile }),
  );
}

/**
 * What the screenshots render (spec 42 §C): real records copied from one commit
 * (captured.json names it) by fixtures/visual/capture.sh, and a real Open-Meteo
 * answer for Skandagiri fetched on 24 December 2026.
 */
const captured = (name: string): string =>
  readFileSync(resolve(here, "../fixtures/visual", name), "utf8");

/**
 * Noon in India on the forecast's first day. The detail draws today's sunrise
 * and outlines this month in the rainfall chart, so with the real clock its
 * screenshots drifted every day, refresh or not.
 */
const NOON = new Date("2026-12-24T12:00:00+05:30");

/**
 * Serve the app its data from the fixtures. The weekly refresh changed three
 * figures of one record and failed a deploy on three screenshots (2026-11-23).
 * A data file with no fixture fails the test by name: falling through to the
 * live file would bring that back unnoticed.
 */
export async function stubData(page: Page): Promise<void> {
  // The URL the app asks for → the fixture's name. climate.json is imported,
  // so the dev server is asked for it as a module.
  await page.route(/\/trailward\/(src\/)?data\//, async (route) => {
    const { pathname } = new URL(route.request().url());
    const name = pathname.replace(/^\/trailward\/(src\/)?data\//, "");
    let body: string;
    try {
      body = captured(name);
    } catch {
      await route.abort();
      throw new Error(`the screenshots have no fixture for ${pathname} (e2e/fixtures/visual)`);
    }
    await route.fulfill(
      pathname.includes("/src/data/")
        ? { contentType: "text/javascript", body: `export default ${body}` }
        : { contentType: "application/json", body },
    );
  });
}

/** The captured record of one trek, for a page rendered outside the app. */
export function capturedTrek(id: string): Trek {
  const { lat, lng } = (JSON.parse(captured("search-index.json")) as Trek[]).find(
    (t) => t.id === id,
  )!;
  const cell = JSON.parse(captured(`cells/${cellKeyFor(lat, lng)}.json`)) as Trek[];
  return cell.find((t) => t.id === id)!;
}

export async function stubApis(page: Page): Promise<void> {
  await page.route(/api\.open-meteo\.com/, (route) =>
    route.fulfill({ contentType: "application/json", body: captured("weather.json") }),
  );
  // Lazy enrichment (spec 19) returns nothing → panels render their stable,
  // data-only state instead of async-populating mid-screenshot.
  for (const host of [
    /nominatim\.openstreetmap\.org/,
    /api\.inaturalist\.org/,
    /\.wikipedia\.org/,
    /commons\.wikimedia\.org/,
    /\.wikimedia\.org/,
    /overpass/,
  ]) {
    await page.route(host, (route) => route.abort());
  }
}

/** Everything the visual suite needs before goto(). */
export async function deterministicPage(page: Page): Promise<void> {
  // Starts at noon and ticks. A frozen Date (setFixedTime) also freezes Leaflet's
  // tile fade at opacity 0, and the screenshots lose the map (see tilesDrawn).
  await page.clock.install({ time: NOON });
  await stubTiles(page);
  await stubApis(page);
  await stubPhotos(page); // after stubApis: the last route wins, and it aborts wikimedia.org
  await stubData(page);
}

/** Wait until the map's tiles are there and have faded in completely. */
export async function tilesDrawn(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const tiles = [...document.querySelectorAll<HTMLImageElement>("img.leaflet-tile")];
    return (
      tiles.length > 0 &&
      tiles.every((t) => t.complete && t.naturalWidth > 0 && getComputedStyle(t).opacity === "1")
    );
  });
}

/** Wait until every photo on screen has been drawn, not merely requested. */
export async function photosDrawn(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    [...document.querySelectorAll<HTMLImageElement>("img:not(.leaflet-container img)")]
      .filter((img) => {
        const r = img.getBoundingClientRect();
        return r.width > 0 && r.bottom > 0 && r.top < window.innerHeight;
      })
      .every((img) => img.complete && img.naturalWidth > 0),
  );
}

/**
 * Wait until the topmost sheet stands at a snap point: its top edge is where a
 * sheet revealing that share of the screen has it. This replaces sleeps "for
 * the transition" (CON-VER-015), one of which had hidden that the screenshot
 * was of a different snap than the one it named.
 */
export async function sheetAt(page: Page, share: number): Promise<void> {
  await page.waitForFunction((share: number) => {
    const sheet = [...document.querySelectorAll('[data-testid="sheet"]')].at(-1);
    const top = window.innerHeight * (1 - share);
    return sheet !== undefined && Math.abs(sheet.getBoundingClientRect().top - top) < 1.5;
  }, share);
}

/**
 * Put an element at the top of the panel it scrolls in, and wait until it stands
 * there. Only that panel moves: scrollIntoView would shift the page behind it.
 */
export async function scrolledToTop(target: Locator): Promise<void> {
  const gap = (move: boolean) =>
    target.evaluate((el, move) => {
      let box = el.parentElement!;
      while (box.scrollHeight <= box.clientHeight || getComputedStyle(box).overflowY !== "auto") {
        box = box.parentElement!;
      }
      const gap = () => el.getBoundingClientRect().top - box.getBoundingClientRect().top;
      if (move) box.scrollTop += Math.floor(gap());
      return Math.abs(gap());
    }, move);
  await gap(true);
  await expect.poll(() => gap(false)).toBeLessThan(1.5);
}

/**
 * Wait until the result list has finished loading its cells (spec 42 §E).
 *
 * Waiting for the "Loading peaks" status to DETACH raced: before React's first
 * render the status does not exist yet, so "detached" was already true and the
 * test went on to race the cell load — failing under machine load, passing
 * when idle (CON-VER-008). `aria-busy="false"` on #results exists only after
 * the list rendered AND loading ended, so it cannot be satisfied early. The
 * timeout bounds a hang; it is not a speed assertion. It sits under the 60 s
 * per-test timeout, but a test that spends long in other waits too can still
 * end on the generic test timeout — that names the test, not this wait.
 */
export async function resultsLoaded(page: Page): Promise<void> {
  await page.locator('#results[aria-busy="false"]').waitFor({ state: "attached", timeout: 50_000 });
}

/**
 * Wait until the map's pins and clusters stop moving (spec 42 §E).
 *
 * This replaces a fixed 600 ms sleep, which a screenshot under load could beat:
 * clusters were captured mid-recompute (2026-10-10, mobile detail baseline).
 * It reads the on-screen position of every pin and cluster each 100 ms and
 * returns once five reads in a row are identical — a state ("stopped
 * changing"), measured at whatever speed the machine runs.
 */
export async function mapSettled(
  page: Page,
  { markers = true }: { markers?: boolean } = {},
): Promise<void> {
  // Fresh state per call: a second call in the same page must not inherit a
  // count that already reached five, or it returns before the map recomputes.
  await page.evaluate(() => {
    const w = window as unknown as { __mapSig?: string; __mapStable?: number };
    w.__mapSig = undefined;
    w.__mapStable = 0;
  });
  await page.waitForFunction(
    (expectMarkers: boolean) => {
      const w = window as unknown as { __mapSig?: string; __mapStable?: number };
      // Pins and clusters only. The radius ring and the origin marker are
      // interactive paths too, drawn at mount, so counting them made "an empty
      // map" impossible to see.
      const sig = [...document.querySelectorAll(".trek-cluster, path.trek-pin")]
        .map((e) => {
          const r = e.getBoundingClientRect();
          // The label too: a cluster recount ("10+" → "20+") moves nothing.
          return `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${e.textContent}`;
        })
        .join("|");
      // Nothing drawn yet is not "settled": an empty map holds still too. A
      // test whose map is MEANT to be empty says so.
      if (sig === "" && expectMarkers) return false;
      w.__mapStable = w.__mapSig === sig ? (w.__mapStable ?? 0) + 1 : 0;
      w.__mapSig = sig;
      return w.__mapStable >= 5; // five repeats: six identical reads
    },
    markers,
    { polling: 100, timeout: 20_000 },
  );
}
