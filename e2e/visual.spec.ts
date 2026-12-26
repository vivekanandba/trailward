/**
 * Visual regression suite (spec 33) — committed linux baselines of the
 * canonical UI states, diffed in CI (the same e2e gate). Tiles and
 * third-party APIs are stubbed, and the records, rainfall and clock are fixtures
 * captured on a named date, so a data refresh cannot change an image
 * (helpers/deterministic.ts, spec 42 §C);
 * `reducedMotion: "reduce"` in the shared config collapses transitions.
 *
 * Baselines come only from the "Update visual baselines" workflow, which renders
 * on the pinned CI image (spec 42 §E). A failing local run leaves its actual and
 * diff images in test-results/.
 */
import { test, expect, type Page } from "@playwright/test";
import {
  deterministicPage,
  mapSettled,
  photosDrawn,
  tilesDrawn,
  resultsLoaded,
  scrolledToTop,
  sheetAt,
} from "./helpers/deterministic";

// Baselines are rendered on linux (local + CI agree); other platforms would
// generate a second, conflicting set.
test.skip(process.platform !== "linux", "visual baselines are linux-only");

const BLR = "oid=bangalore&olat=12.97160&olng=77.59460&on=Bengaluru";

async function settled(page: Page, url: string, markers = true): Promise<void> {
  await deterministicPage(page);
  await page.goto(url);
  await resultsLoaded(page);
  await mapSettled(page, { markers });
  await tilesDrawn(page);
  await photosDrawn(page);
}

/** The detail with everything it fetches on screen: the photo and the weather. */
async function detailComplete(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: "Skandagiri" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Skandagiri", exact: true })).toHaveJSProperty(
    "naturalWidth",
    256, // the stub image: drawn, not merely requested
  );
  await expect(page.getByText(/17°C/)).toBeAttached();
  if (isMobile(page)) await sheetAt(page, 0.55);
}

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1440) < 1024;

test("visual: list view, light", async ({ page }) => {
  await settled(page, `/?${BLR}`);
  await expect(page).toHaveScreenshot("list-light.png");
});

test("visual: list view, dark", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await settled(page, `/?${BLR}`);
  await expect(page).toHaveScreenshot("list-dark.png");
});

test("visual: detail open, light", async ({ page }) => {
  await settled(page, `/?${BLR}&sel=skandagiri`);
  await detailComplete(page);
  await expect(page).toHaveScreenshot("detail-light.png");
});

test("visual: detail open, dark", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await settled(page, `/?${BLR}&sel=skandagiri`);
  await detailComplete(page);
  await expect(page).toHaveScreenshot("detail-dark.png");
});

test("visual: detail scrolled to its facts, sun and rainfall", async ({ page }) => {
  // The photo pushes all of this below the fold of the two images above: on the
  // phone every fact, on the desktop the last ones.
  await settled(page, `/?${BLR}&sel=skandagiri`);
  await detailComplete(page);
  if (isMobile(page)) {
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /resize panel/i })
      .press("ArrowUp");
    await sheetAt(page, 0.92);
  }
  const first = page.getByText("Distance from Bengaluru", { exact: true });
  await scrolledToTop(first);
  // The state this image exists for: all of it inside the panel at once.
  for (const label of ["Elevation", "Ground cover", "Night trek"]) {
    await expect(page.locator("dt", { hasText: label })).toBeInViewport({ ratio: 1 });
  }
  await expect(page.getByText(/^Sunrise \d/)).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("img", { name: /^Mean monthly rainfall/ })).toBeInViewport({
    ratio: 1,
  });
  await expect(page).toHaveScreenshot("detail-facts.png");
});

test("visual: empty state (impossible filter combo)", async ({ page }) => {
  await settled(page, `/?${BLR}&q=zzzznomatch`, false); // no pins, by design
  await expect(page.getByText(/No treks match/)).toBeVisible();
  await expect(page).toHaveScreenshot("empty.png");
});

test("visual: filters surface", async ({ page }) => {
  // With a filter active: on desktop the rail is always open, so without one
  // this screenshot was byte-identical to list-light and covered nothing.
  await settled(page, `/?${BLR}&d=Hard`);
  if (isMobile(page)) {
    await page.getByRole("button", { name: /^Filters/ }).click();
    await sheetAt(page, 0.92);
  }
  await expect(page.getByLabel("Search treks")).toBeVisible();
  await expect(page).toHaveScreenshot("filters.png");
});

test("visual: command palette open", async ({ page }) => {
  // The palette is the only way across the country (spec 38) and nothing
  // captured it: a change to its layout or contrast shipped unseen.
  await settled(page, `/?${BLR}`);
  if (isMobile(page)) {
    await page.getByRole("button", { name: /search any summit/i }).click();
  } else {
    await page.keyboard.press("ControlOrMeta+k");
  }
  const palette = page.getByRole("dialog");
  await expect(palette.getByRole("combobox")).toBeVisible();
  await palette.getByRole("combobox").fill("Kumara");
  await expect(palette.getByRole("option").first()).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveScreenshot("palette.png");
});

test("visual: results sheet at its full snap", async ({ page }) => {
  // Mobile only. The sheet opens at its half snap, which the list view above
  // captures; this is the one above it.
  test.skip(!isMobile(page), "the sheet exists only on the mobile layout");
  await settled(page, `/?${BLR}`);
  await page.getByRole("button", { name: /^Filters/ }).waitFor();
  await sheetAt(page, 0.55);
  const handle = page
    .getByRole("button", { name: /resize panel/i })
    .or(page.locator('[aria-label="Resize panel"]'));
  await handle.first().press("ArrowUp");
  await sheetAt(page, 0.92);
  await expect(page).toHaveScreenshot("sheet-full.png");
});
