import { test, expect, type Page } from "@playwright/test";
import { mapSettled, resultsLoaded, stubTiles } from "./helpers/deterministic";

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

// The map from the keyboard (spec 37). Pins and clusters answered a mouse only:
// none was a tab stop, had a name, or heard a key.
const mapRegion = (page: Page) => page.getByRole("region", { name: "Map of treks" });
const openMap = async (page: Page): Promise<void> => {
  await page.goto("/");
  await resultsLoaded(page);
  await mapSettled(page);
};

/** Where the results sheet begins; on desktop there is none, so past the bottom. */
const sheetTop = async (page: Page): Promise<number> => {
  const sheet = page.getByTestId("sheet");
  return (await sheet.count()) > 0 ? (await sheet.first().boundingBox())!.y : Infinity;
};
/** The map's biggest cluster in view: its members are far enough apart to zoom to. */
const biggestCluster = async (page: Page) => {
  const name = await page
    .locator('.trek-cluster[tabindex="0"]')
    .evaluateAll(
      (els) =>
        els
          .map((e) => e.getAttribute("aria-label") ?? "")
          .sort((a, b) => parseInt(b, 10) - parseInt(a, 10))[0],
    );
  return page.getByRole("button", { name, exact: true });
};

test("Tab goes from the map to the zoom buttons, then a named pin or cluster (spec 37)", async ({
  page,
}) => {
  await openMap(page);
  await mapRegion(page).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Zoom in", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  const focused = page.locator(".trek-hit:focus, .trek-cluster:focus");
  await expect(focused).toHaveRole("button");
  await expect(focused).toHaveAccessibleName(/^(\d+ treks, zoom in|.+, .+, ~\d+ km( by road)?)$/);
});

test("Enter on a cluster zooms in and leaves focus on the map (spec 37)", async ({ page }) => {
  await openMap(page);
  const biggest = await biggestCluster(page);
  await biggest.first().focus();
  await page.keyboard.press("Enter");
  await expect(biggest).toHaveCount(0);
  await expect(mapRegion(page)).toBeFocused();

  // Zoomed in, pins just outside the view are drawn too; none is a tab stop.
  await mapSettled(page);
  const stops = await mapRegion(page).evaluate(
    (map, sheet) => {
      const { left, right, top, bottom } = map.getBoundingClientRect();
      const view = { left, right, top, bottom: Math.min(bottom, sheet) };
      return [...map.querySelectorAll(".trek-hit, .trek-cluster")].map((el) => {
        const r = el.getBoundingClientRect();
        const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
        // How far inside the view the centre is; negative is outside.
        const inside = Math.min(x - view.left, view.right - x, y - view.top, view.bottom - y);
        return { inside, stop: el.getAttribute("tabindex") === "0" };
      });
    },
    await sheetTop(page),
  );
  // A pixel of slack at the edge, where rounding may go either way.
  expect(stops.filter((s) => s.inside < -1 && s.stop)).toEqual([]);
  expect(stops.filter((s) => s.inside > 1 && !s.stop)).toEqual([]);
  expect(stops.some((s) => s.inside < -1)).toBe(true);
});

test("a click on a focused cluster leaves focus on the map (spec 37)", async ({ page }) => {
  // What a screen reader sends to a button: a click, with no key event before it.
  await openMap(page);
  const biggest = await biggestCluster(page);
  await biggest.first().focus();
  await biggest.first().evaluate((el: HTMLElement) => el.click());
  await expect(biggest).toHaveCount(0);
  await expect(mapRegion(page)).toBeFocused();
});

test("no pin behind the results sheet is a tab stop, at any height of it (spec 37)", async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 1440) >= 1024, "only phones have the sheet");
  await openMap(page);
  const handle = page.getByRole("button", { name: "Resize panel" });
  const viewport = page.viewportSize()!.height;
  const stopsBelow = async (y: number) =>
    page
      .locator('.trek-hit[tabindex="0"], .trek-cluster[tabindex="0"]')
      .evaluateAll((els, line) => {
        const ys = els.map((e) => e.getBoundingClientRect()).map((r) => r.y + r.height / 2);
        return { stops: ys.length, below: ys.filter((mid) => mid > line + 1).length };
      }, y);
  // Half, as it opens; then peek, which uncovers more of the map; then full, all of it covered.
  const seen: number[] = [];
  for (const [keys, height] of [
    ["", 0.55],
    ["ArrowDown", 0.22],
    ["ArrowUp ArrowUp", 0.92],
  ] as const) {
    for (const key of keys.split(" ").filter(Boolean)) await handle.press(key);
    await expect.poll(() => sheetTop(page)).toBeCloseTo(viewport * (1 - height), 0);
    const { stops, below } = await stopsBelow(await sheetTop(page));
    expect(below, `sheet at ${height}`).toBe(0);
    seen.push(stops);
  }
  expect(seen[0]).toBeGreaterThan(0);
  expect(seen[1]).toBeGreaterThan(seen[0]);
  expect(seen[2]).toBe(0);
});

test("Space on a pin opens that peak (spec 37)", async ({ page }) => {
  await openMap(page);
  const pin = page.locator('.trek-hit[tabindex="0"]').first();
  const label = (await pin.getAttribute("aria-label")) ?? "";
  await pin.focus();
  await page.keyboard.press("Space");
  const title = page.getByRole("dialog").getByRole("heading", { level: 2 });
  await expect(title).toBeVisible();
  expect(label.startsWith(`${await title.innerText()}, `)).toBe(true);
});

// The shapes, read back from the paths the browser drew. A screenshot cannot
// guard them: pins are so few pixels that all of them fit in its 1% tolerance.
const shapesByColour = (page: Page, paths: string) =>
  page.locator(paths).evaluateAll((pins) => {
    const seen: Record<string, string[]> = {};
    for (const p of pins) {
      const d = p.getAttribute("d") ?? "";
      const corners = (d.match(/L/g) ?? []).length + 1;
      const disc = d.includes("a");
      const dotted = disc && /z\s*M/.test(d);
      const shape = dotted ? "dotted disc" : disc ? "disc" : `${corners} corners`;
      const fill = p.getAttribute("fill") ?? "";
      if (!(seen[fill] ??= []).includes(shape)) seen[fill].push(shape);
    }
    return seen;
  });
const SHAPES: Record<string, string[]> = {
  "#2e7d32": ["disc"], // Easy
  "#b45309": ["4 corners"], // Moderate
  "#c62828": ["3 corners"], // Hard
  "#64748b": ["dotted disc"], // no grade
};

test("each difficulty has its own shape on the map, not only a colour (issue #111)", async ({
  page,
}) => {
  await openMap(page);
  const graded = await shapesByColour(page, "path.trek-pin");
  // High mountains: most peaks here have no grade (spec 46).
  await page.goto("/?oid=x&on=Leh&olat=34.16&olng=77.58&r=60");
  await resultsLoaded(page);
  await mapSettled(page);
  const high = await shapesByColour(page, "path.trek-pin");
  expect(Object.keys(graded).length).toBeGreaterThan(1);
  expect(Object.keys(high)).toContain("#64748b");
  for (const seen of [graded, high]) {
    for (const [fill, shapes] of Object.entries(seen)) expect(shapes, fill).toEqual(SHAPES[fill]);
  }
});

test("the legend explains every shape and nothing covers it (issue #111)", async ({ page }) => {
  await page.goto("/?oid=x&on=Leh&olat=34.16&olng=77.58&r=60");
  await resultsLoaded(page);
  await mapSettled(page);
  expect(await shapesByColour(page, '[data-testid="legend"] path')).toEqual(SHAPES);
  // Above the results sheet on a phone, clear of the zoom buttons.
  const rows = page.getByTestId("legend").locator(":scope > div");
  expect(
    await rows.evaluateAll((els) =>
      els
        .filter((el) => {
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return !top || !el.contains(top);
        })
        .map((el) => el.textContent),
    ),
  ).toEqual([]);
  const legend = (await page.getByTestId("legend").boundingBox())!;
  const zoom = (await page.locator(".leaflet-control-zoom").boundingBox())!;
  expect(legend.y).toBeGreaterThan(zoom.y + zoom.height);
});

test("the difficulty bar is also in words (issue #111)", async ({ page }) => {
  await openMap(page);
  await expect(page.getByTestId("spread")).toHaveText(/^\d+ easy · \d+ moderate · \d+ hard$/);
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
