import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
import { renderTrekPage } from "../scripts/lib/trekPage";
import { resultsLoaded, stubApis, stubTiles } from "./helpers/deterministic";

// The photo weight of a first visit (spec 06), with no live network. Every photo
// request is answered from a fixture, so bytes are not measured: each rendition
// is charged a ceiling instead, and a URL that is not a rendition has none.
//
// The ceiling is the largest 120px file among the list's photos, by HEAD request
// on 2026-12-24: Bilikal_Rangaswamy_Temple.png, 18,681 B. The
// list's 18 photos were 19.4 MB as originals and are 108 KB at 120px. The budget
// has room for about 50, so a data refresh that finds a few more still passes.
const CEILING_BYTES: Record<string, number> = { "120": 19_000 };
const BUDGET_BYTES = 1_000_000;

const photo = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "fixtures/tile-light.png"),
);
const WIKIMEDIA = /^https?:\/\/[a-z]+\.wikimedia\.org\//;
const widthOf = (url: string): string =>
  /\/thumb\/.*\/(?:[a-z0-9-]+-)?(\d+)px-[^/]+$/.exec(url)?.[1] ??
  /Special:FilePath\/[^/?]+\?width=(\d+)$/.exec(url)?.[1] ??
  "original";

test("a first visit downloads small renditions, never an original (spec 06)", async ({ page }) => {
  await stubTiles(page);
  await stubApis(page);
  const requested: string[] = [];
  await page.route(WIKIMEDIA, (route) => route.fulfill({ contentType: "image/png", body: photo }));
  // Everything the page draws that is not ours or a map tile is a photo.
  page.on("request", (r) => {
    if (r.resourceType() !== "image" || !/^https?:/.test(r.url())) return;
    const { hostname } = new URL(r.url());
    if (hostname !== "localhost" && !/tile\.opentopomap\.org$|cartocdn\.com$/.test(hostname))
      requested.push(r.url());
  });
  await page.goto("/");
  await resultsLoaded(page);

  // Every photo in the list, not only those near the viewport: how far ahead a
  // browser loads a lazy image is its own choice.
  const srcs = await page
    .locator("#results img")
    .evaluateAll((els) => els.map((el) => (el as HTMLImageElement).src));
  // An empty list would pass any budget.
  expect(srcs.length).toBeGreaterThan(5);
  await page.locator("#results img").first().scrollIntoViewIfNeeded();
  await expect.poll(() => requested.length).toBeGreaterThan(0);

  const urls = [...new Set([...srcs, ...requested])];
  expect(urls.filter((u) => !(widthOf(u) in CEILING_BYTES))).toEqual([]);
  const bytes = urls.reduce((n, u) => n + CEILING_BYTES[widthOf(u)], 0);
  expect(bytes).toBeLessThanOrEqual(BUDGET_BYTES);
});

const ORIGINAL = "https://upload.wikimedia.org/wikipedia/commons/a/a8/Skandagiri.jpg";
const trekPage = renderTrekPage(
  {
    id: "skandagiri",
    name: "Skandagiri",
    lat: 13.5,
    lng: 77.69,
    tier: "curated",
    sources: ["https://en.wikipedia.org/wiki/Skandagiri"],
    verified: true,
    image: { url: ORIGINAL, attribution: "Wikimedia Commons" },
  },
  "skandagiri",
);

test("a trek page's photo falls back to the original when a rendition fails (spec 06)", async ({
  page,
}) => {
  await page.route(WIKIMEDIA, (route) =>
    route.request().url() === ORIGINAL
      ? route.fulfill({ contentType: "image/png", body: photo })
      : route.fulfill({ status: 429 }),
  );
  await page.setContent(trekPage);
  const img = page.locator("figure img");
  await img.scrollIntoViewIfNeeded();
  await expect(img).toHaveJSProperty("currentSrc", ORIGINAL);
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0);
});

test("a trek page's photo that cannot load asks twice, then leaves no gap (spec 06)", async ({
  page,
}) => {
  const requested: string[] = [];
  await page.route(WIKIMEDIA, (route) => {
    requested.push(route.request().url());
    return route.fulfill({ status: 429 });
  });
  await page.setContent(trekPage);
  await page.locator("h1").scrollIntoViewIfNeeded();
  await expect.poll(() => requested.length).toBeGreaterThan(1);
  await expect(page.locator("figure")).toHaveCount(0);
  // A handler that kept retrying would have made hundreds by now.
  await page.waitForTimeout(500);
  expect(requested).toHaveLength(2);
  expect(requested[1]).toBe(ORIGINAL);
});
