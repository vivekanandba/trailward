import { test, expect, type Page } from "@playwright/test";
import { resultsLoaded, stubTiles } from "./helpers/deterministic";

// Basemap tiles are served from committed PNGs here too (CON-VER-008).
//
// These tests used to pull real tiles from CARTO/OpenTopoMap, which made the
// suite fail under parallel load on a DIFFERENT test each run while every one
// passed in isolation — the exact signature of a suite-level defect. Measured:
// two consecutive runs of the mobile project failed on
// "difficulty legend" and then "default Bangalore view", the latter on
// `img.leaflet-tile` being hidden, with a third run fully green.
//
// Stubbing does not weaken the tile assertions: `route.fulfill` replaces the
// RESPONSE, so `img.src` still carries the real opentopomap/cartocdn URL that
// the basemap-switch and zoom tests read.
test.beforeEach(async ({ page }) => {
  await stubTiles(page);
});

// On mobile (spec 33) the FilterBar lives behind the results sheet's Filters
// button; on desktop it sits in the always-open rail.
async function openFilters(page: Page): Promise<void> {
  if ((page.viewportSize()?.width ?? 1440) < 1024) {
    await page.getByRole("button", { name: /^Filters/ }).click();
  }
}

/**
 * The visible result count, read only once it has stopped moving.
 *
 * Cells stream in after the preset is applied, so a count sampled immediately
 * is a number that is still growing. Two filter tests took `before` from that
 * moving value and then polled for a SMALLER one — which never arrived when
 * more cells landed after the sample, and the test sat until the 30 s timeout.
 * Under parallel load it was a different one of them each run (CON-VER-008).
 */
async function settledCount(page: Page): Promise<number> {
  const read = async (): Promise<number> =>
    Number(
      (
        await page
          .getByText(/^\d+ treks?$/)
          .first()
          .innerText()
      ).replace(/\D/g, ""),
    );
  let last = await read();
  for (let stable = 0; stable < 3; ) {
    await page.waitForTimeout(250);
    const now = await read();
    stable = now === last ? stable + 1 : 0;
    last = now;
  }
  return last;
}

test("default Bangalore view renders map, markers and curated treks", async ({ page }) => {
  await page.goto("/");

  // App shell
  await expect(page.getByRole("heading", { name: "Trailward" })).toBeVisible();

  // Curated data in the list
  await expect(page.getByText("Skandagiri")).toBeVisible();

  // Leaflet map: tiles + interactive markers. Trek pins are SVG paths; dense
  // sets collapse into counted divIcon cluster badges (spec 33) — both count
  // as interactive results on the map.
  await expect(page.locator("img.leaflet-tile").first()).toBeVisible();
  const pins = await page.locator("path.leaflet-interactive").count();
  const clusters = await page.locator(".trek-cluster").count();
  expect(pins + clusters).toBeGreaterThan(5);
});

test("Bangalore's full radius caps the list and points overflow to the map (spec 16)", async ({
  page,
}) => {
  await page.goto("/?oid=bangalore&olat=12.97160&olng=77.59460&on=Bengaluru&r=500");
  // A 500 km radius loads many cells; wait for them by state, not by clock.
  await resultsLoaded(page);
  // GeoNames listed summits push Bangalore past the 300-row cap: the footer must
  // appear so the thousands of extra pins are still discoverable via the map.
  await expect(page.getByText(/\+[\d,]+ more on the map/)).toBeVisible();
});

test("selecting a trek opens its detail with a directions link", async ({ page }) => {
  await page.goto("/");
  await page.getByText("Skandagiri").first().click();
  await expect(page.getByRole("heading", { name: "Skandagiri" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Directions" })).toBeVisible();
});

test("difficulty filter narrows the list", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Skandagiri")).toBeVisible(); // Moderate trek, present by default
  await openFilters(page);
  await page.getByRole("button", { name: "Hard", exact: true }).click();
  // Filtering to Hard drops the Moderate Skandagiri and keeps a Hard trek.
  await expect(page.getByText("Skandagiri")).toHaveCount(0);
  await expect(page.getByText("Savandurga")).toBeVisible();
});

test("a shared URL restores filters and the open trek", async ({ page }) => {
  await page.goto("/?oid=bangalore&olat=12.97160&olng=77.59460&on=Bengaluru&d=Hard&sel=savandurga");
  await expect(page.getByRole("dialog").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Savandurga" })).toBeVisible();
  // The restored difficulty chip: in the rail on desktop; on mobile it lives
  // in the filter sheet, which is inert-blocked behind the open detail — the
  // restored-filter proof there is the Filters badge instead (checked once
  // the detail is closed in other flows).
  if ((page.viewportSize()?.width ?? 1440) >= 1024) {
    await expect(page.getByRole("button", { name: "Hard", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  }
});

test("a preset region shows topography-ranked discovery peaks", async ({ page }) => {
  await page.goto("/");
  // Jump to a precomputed preset region (baked discovery, no live call needed).
  await page.getByRole("button", { name: "Pune" }).click();

  // The topography banner and estimated-difficulty labels appear.
  await expect(page.getByText(/ranked by terrain/i)).toBeVisible();
  await expect(page.getByText(/est\./i).first()).toBeVisible();

  // Opening a discovery peak shows the computed Terrain section.
  await page.getByText(/est\./i).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByText("Terrain", { exact: true })).toBeVisible();
  await expect(page.getByText(/hidden-gem score/i)).toBeVisible();
  await expect(page.getByText(/(community|terrain-detected) · unverified/i)).toBeVisible();
});

test("hidden-gems filter narrows a preset region's list", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Pune" }).click();
  await expect(page.getByText(/ranked by terrain/i)).toBeVisible();
  // The list rail is CAPPED at 300 rows, so with terrain-detected pins (spec 27)
  // row counts no longer move — assert on the true result count instead.
  const before = await settledCount(page);
  await openFilters(page);
  await page.getByLabel("Hidden gems only").check();
  await expect.poll(() => settledCount(page)).toBeLessThan(before);
});

test("named-pins-only filter hides Unnamed detected pins (spec 31)", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Pune" }).click();
  await expect(page.getByText(/ranked by terrain/i)).toBeVisible();
  const before = await settledCount(page);
  await openFilters(page);
  await page.getByLabel("Named pins only").check();
  await expect.poll(() => settledCount(page)).toBeLessThan(before);
  // Every remaining row is a real name — no "Unnamed …" placeholders.
  await expect(page.getByRole("list").getByText(/^Unnamed (peak|hill)/)).toHaveCount(0);
});

test("any city works — a non-preset origin shows nearby peaks (spec 30)", async ({ page }) => {
  // Mysuru was never a preset region; with region-free cells (spec 30) it gets
  // real ranked peaks purely by distance.
  await page.goto("/?oid=geo%3A12.29%2C76.64&olat=12.2958&olng=76.6394&on=Mysuru&r=100");
  await expect(page.getByText(/ranked by terrain/i)).toBeVisible();
  await expect(page.getByText(/est\./i).first()).toBeVisible();
  const count = Number(
    (
      await page
        .getByText(/^\d+ treks?$/)
        .first()
        .innerText()
    ).replace(/\D/g, ""),
  );
  expect(count).toBeGreaterThan(50);
});

test("the map shows a difficulty legend with live counts", async ({ page }) => {
  await page.goto("/");
  // The legend rows carry counts (spec 33) — "Hard · 12" — distinct from the
  // bare filter chips in the rail.
  await expect(page.getByText(/^Hard · [\d,]+$/)).toBeVisible();
  await expect(page.getByText(/^Moderate · [\d,]+$/)).toBeVisible();
});

test("cluster badges show counts and clicking one always answers (spec 33)", async ({ page }) => {
  await page.goto("/");
  // Overlapping badges paint in DOM order — the LAST is topmost and can't be
  // intercepted by a sibling (the first can, which Playwright rejects).
  const cluster = page.locator(".trek-cluster").last();
  await expect(cluster).toBeVisible();
  await expect(cluster).toHaveText(/^\d+\+?$/); // a visible member count
  // Tile URLs carry the zoom level (/z/x/y) — the strongest "the map answered"
  // signal that needs no app internals.
  const maxTileZoom = async (): Promise<number> => {
    const srcs = await page
      .locator("img.leaflet-tile")
      .evaluateAll((imgs) => imgs.map((i) => (i as HTMLImageElement).src));
    return Math.max(0, ...srcs.map((u) => Number(/\/(\d+)\/\d+\/\d+/.exec(u)?.[1] ?? 0)));
  };
  const zoomBefore = await maxTileZoom();
  await cluster.click();
  // The click either zoomed the map in or opened a detail dialog — never nothing.
  await expect
    .poll(async () => {
      const dialogOpen = (await page.getByRole("dialog").count()) > 0;
      const zoomedIn = (await maxTileZoom()) > zoomBefore;
      return dialogOpen || zoomedIn ? "answered" : "nothing";
    })
    .toBe("answered");
});

test("selecting from the map highlights and reveals the row in the list (spec 33)", async ({
  page,
}) => {
  await page.goto("/?sel=skandagiri");
  // Deep-linked selection: the list row carries the current marker and is
  // scrolled into view. On mobile the detail overlay covers the rail — the
  // scroll sync is a desktop-rail behaviour.
  const row = page.locator("#trek-row-skandagiri button");
  await expect(row).toHaveAttribute("aria-current", "true");
  if ((page.viewportSize()?.width ?? 0) >= 1024) await expect(row).toBeInViewport();
});

test("basemap defaults to terrain and toggles to the street map", async ({ page }) => {
  await page.goto("/");
  // Terrain (OpenTopoMap) is the default for this trekking app.
  await expect(page.locator('img.leaflet-tile[src*="opentopomap.org"]').first()).toBeVisible();
  await page.getByRole("button", { name: "map", exact: true }).click();
  await expect(page.locator('img.leaflet-tile[src*="cartocdn.com"]').first()).toBeVisible();
});

test("clicking another peak switches the open detail (desktop side panel)", async ({ page }) => {
  // Desktop-only: on mobile the detail is a full-screen modal that covers the list.
  test.skip((page.viewportSize()?.width ?? 0) < 1024, "desktop side-panel behaviour");
  await page.goto("/");
  await page.getByText("Skandagiri").first().click();
  await expect(page.getByRole("heading", { name: "Skandagiri" })).toBeVisible();
  // With the detail open, click a different peak in the list — it should switch.
  await page.getByText("Nandi Hills").first().click();
  await expect(page.getByRole("heading", { name: "Nandi Hills" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Skandagiri" })).toHaveCount(0);
});

test("'use my location' sets the origin from geolocation", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 15.85, longitude: 74.5 }); // near the W. Ghats
  await page.goto("/");
  await page.getByRole("button", { name: "Use my location" }).click();
  await expect(page.getByLabel("Search for an origin place")).toHaveAttribute(
    "placeholder",
    /My location/,
  );
});

test("granted permission refreshes the origin on load, silently (spec 34)", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 15.85, longitude: 74.5 });
  await page.goto("/"); // no clicks: the stale persisted origin refreshes itself
  await expect(page.getByLabel("Search for an origin place")).toHaveAttribute(
    "placeholder",
    /My location/,
  );
  // A deep-linked origin is NEVER overridden by the device location.
  await page.goto("/?oid=bangalore&olat=12.97160&olng=77.59460&on=Bengaluru");
  await expect(page.getByLabel("Search for an origin place")).toHaveAttribute(
    "placeholder",
    /Bengaluru/,
  );
});

test("without permission a dismissible location nudge appears (spec 34)", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Use my location" }).nth(1)).toBeVisible();
  await page.getByRole("button", { name: "Dismiss location suggestion" }).click();
  await expect(page.getByText(/Seeing treks near/)).toHaveCount(0);
});

test("a trek can be downloaded as GPX", async ({ page }) => {
  await page.goto("/");
  await page.getByText("Skandagiri").first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "GPX", exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("skandagiri.gpx");
});

// Regression: on narrow viewports the map used to collapse to 0px because the
// list rail consumed the whole column, leaving nothing for the flex-basis-0 map
// (App.tsx body layout). The map must occupy a real slice of the viewport.
test("map is actually visible on a mobile viewport", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("img.leaflet-tile").first()).toBeVisible();
  const map = page.locator(".leaflet-container");
  const box = await map.boundingBox();
  const viewport = page.viewportSize();
  expect(box, "map container should have a layout box").not.toBeNull();
  // At least a third of the viewport height, so it's genuinely usable — not a sliver.
  expect(box!.height).toBeGreaterThan((viewport?.height ?? 0) / 3);
  expect(box!.width).toBeGreaterThan(0);
});

test("the command palette finds a summit anywhere in India (spec 38)", async ({ page }) => {
  await page.goto("/");
  // Desktop shows a labelled control in the header; mobile shows an icon
  // button in the results-sheet toolbar. Both open the same palette.
  await page.getByRole("button", { name: "Search any summit in India" }).first().click();
  const input = page.getByRole("combobox", { name: /Search summits by name/ });
  await expect(input).toBeFocused();
  // Savandurga is near Bengaluru; the point is that the palette searches the
  // whole committed index, not just the rows currently loaded.
  await input.fill("savandurga");
  await expect(page.getByRole("option").first()).toBeVisible();
  await input.press("Enter");
  // The map travelled there: the origin changed and the trek is selected.
  await expect(page).toHaveURL(/[?&]sel=/);
  await expect(page.getByRole("dialog").filter({ hasText: "Savandurga" }).first()).toBeVisible();
});

test("the palette keeps focus, closes on Escape and gives focus back (spec 38)", async ({
  page,
}) => {
  await page.goto("/");
  const opener = page.getByRole("button", { name: "Search any summit in India" }).first();
  // Pressed from the keyboard: that is who needs focus to come back.
  await opener.focus();
  await page.keyboard.press("Enter");
  const input = page.getByRole("combobox", { name: /Search summits by name/ });
  await expect(input).toBeFocused();
  await input.fill("kumara");
  await expect(page.getByRole("option").first()).toBeVisible();
  // The input is the only stop: Tab in either direction stays on it.
  await page.keyboard.press("Tab");
  await expect(input).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(input).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(input).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("a resting mouse does not take the palette's selection (spec 38)", async ({ page }) => {
  // Only a browser lays rows out under the pointer; jsdom cannot show this.
  await page.setViewportSize({ width: 1000, height: 600 });
  await page.goto("/");
  await page.keyboard.press("Control+k");
  const input = page.getByRole("combobox", { name: /Search summits by name/ });
  await expect(input).toBeFocused();
  await page.mouse.move(500, 300); // where a row is about to appear
  await input.fill("hill");
  const rows = page.getByRole("option");
  await expect(rows).toHaveCount(8);
  // The browser reports a pointer over moved content a moment after it moves.
  const settle = () => page.waitForTimeout(150);
  await settle();
  await expect(rows.nth(0)).toHaveAttribute("aria-selected", "true");
  for (let i = 1; i < 8; i++) {
    await page.keyboard.press("ArrowDown");
    await settle();
    await expect(rows.nth(i)).toHaveAttribute("aria-selected", "true");
  }
  // The last row was below the fold, so the list did scroll under the mouse.
  const scrolled = () => page.getByRole("listbox").evaluate((el) => el.scrollTop);
  expect(await scrolled()).toBeGreaterThan(0);
  // A mouse that really moves still chooses.
  await page.mouse.move(500, 240);
  await page.mouse.move(500, 236);
  await expect(rows.nth(7)).toHaveAttribute("aria-selected", "false");
});

test("a guided path narrows the results (spec 38)", async ({ page }) => {
  await page.goto("/");
  const count = async (): Promise<number> =>
    Number(
      (
        await page
          .getByText(/^\d+ treks?$/)
          .first()
          .innerText()
      ).replace(/\D/g, ""),
    );
  // The count element is visible while cells are still loading and reads 0;
  // wait for real data before sampling, or the comparison is against nothing.
  await expect.poll(count).toBeGreaterThan(0);
  const before = await count();
  await page.getByRole("button", { name: "My first hill" }).click();
  await expect.poll(count).toBeLessThan(before);
});
