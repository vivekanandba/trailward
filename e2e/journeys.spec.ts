/**
 * Journeys (spec 42 §D) — what someone was trying to DO, asserted end to end.
 *
 * The existing specs check features: a filter narrows a list, a URL restores
 * state. Those are necessary and they all pass while a person is still unable
 * to get from "I'm in Bengaluru and want a hill this weekend" to a route on
 * their phone. Each test here is one of those arcs, and it fails if any step
 * in the middle breaks — which is the point.
 */
import { test, expect, type Page } from "@playwright/test";
import { resultsLoaded } from "./helpers/deterministic";

const isMobile = (page: Page): boolean => (page.viewportSize()?.width ?? 1440) < 1024;

test("find a trek near a place, then get directions to it", async ({ page }) => {
  await page.goto("/");

  // 1. Start somewhere. The origin is the thing every distance is measured
  //    from, so the journey begins by choosing it.
  await page.getByRole("button", { name: "Bengaluru" }).click();

  // 2. Narrow to something achievable. Moderate keeps Skandagiri, a CURATED
  //    seed committed by hand — a journey must not depend on the discovery
  //    population, which refresh-data.yml regenerates (spec 42 edge cases).
  if (isMobile(page)) await page.getByRole("button", { name: /^Filters/ }).click();
  await page.getByRole("button", { name: "Moderate", exact: true }).click();
  if (isMobile(page)) await page.keyboard.press("Escape");

  // 3. Open it and get a route out of it.
  await page.getByText("Skandagiri").first().click();
  const detail = page.getByRole("dialog");
  await expect(detail).toBeVisible();

  const directions = detail.getByRole("link", { name: "Directions" });
  await expect(directions).toBeVisible();
  const href = await directions.getAttribute("href");
  const params = new URL(href!).searchParams;

  // The destination is the mapped parking, not the summit (spec 48).
  expect(params.get("destination")).toBe("13.4240763,77.6916755");
  expect(href).not.toContain("undefined");
  expect(href).not.toContain("NaN");
  // And the ORIGIN is deliberately absent (spec 06/34): Maps routes from
  // where the phone actually is. Pinning the search origin here is the bug
  // that routed someone browsing Himachal from 2,400 km away in Bengaluru.
  expect(params.get("origin")).toBeNull();
});

test("arrive from a search engine on a trek page, and open it on the map", async ({ page }) => {
  // Someone lands on a generated page from Google and follows its link into
  // the map. That link is `/trailward/?sel=<id>` and carries NO origin params
  // (trekPage.ts) — so this must use exactly that shape. An earlier version
  // of this test added origin params the generated page never emits, which
  // meant a change to the CTA would not have failed anything.
  await page.goto("/?sel=skandagiri");
  await expect(page.getByRole("heading", { name: "Skandagiri" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Directions" })).toBeVisible();
});

test("jump to a summit in another state without touching the map", async ({ page }) => {
  await page.goto("/");
  // The ⌘K listener is attached in an effect after the app mounts. A key
  // pressed before that is simply lost and the palette never opens, however
  // long the test waits — so wait for the app to be up first (spec 42 §E).
  await resultsLoaded(page);

  // The palette is how someone crosses the country. On mobile it opens from
  // the search affordance rather than a keyboard shortcut.
  if (isMobile(page)) {
    await page
      .getByRole("button", { name: /search/i })
      .first()
      .click();
  } else {
    await page.keyboard.press("ControlOrMeta+k");
  }
  const palette = page.getByRole("dialog");
  // The palette is a lazy chunk (~450 KB); under load its first fetch can take
  // longer than the 5 s default. The bound catches a hang, not slowness.
  await expect(palette).toBeVisible({ timeout: 20_000 });

  await palette.getByRole("combobox").fill("Kumara");
  // A result for a summit far outside the current radius must be reachable —
  // the whole point of the palette is that it is not radius-bound.
  const hit = palette.getByRole("option").first();
  await expect(hit).toBeVisible({ timeout: 20_000 });
  const chosen = (await hit.innerText()).split("\n")[0].trim();
  await hit.click();

  // The goal was to LAND on that summit, not merely to close a dialog. Assert
  // the summit is open by name. Note what does NOT work here: the detail is
  // itself a dialog, so "a dialog is visible" asserts nothing, and the header
  // keeps its own place-search combobox, so counting comboboxes asserts
  // nothing either.
  await expect(page.getByRole("listbox")).toHaveCount(0); // the palette's results are gone
  await expect(page.getByRole("heading", { name: chosen })).toBeVisible();
});

test("reach the results with the keyboard alone", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Skandagiri")).toBeVisible();

  // The skip link is invisible until focused, so it is exactly the thing that
  // rots unnoticed. What matters to a keyboard user is that it is REACHABLE
  // early — not that it holds one particular ordinal, which differs between
  // the desktop rail and the mobile sheet (measured: first stop on desktop,
  // later on mobile, where a scroll container precedes it).
  const skip = page.getByRole("link", { name: /skip to (results|content)/i });
  let reached = false;
  for (let i = 0; i < 5 && !reached; i++) {
    await page.keyboard.press("Tab");
    reached = await skip.evaluate((el) => el === document.activeElement).catch(() => false);
  }
  expect(reached, "the skip link was not reachable in the first 5 tab stops").toBe(true);
  await skip.press("Enter");

  // Focus must land in the results region, not back at the top of the page.
  const focused = page.locator(":focus");
  await expect(focused).toBeVisible();
  const landedInResults = await focused.evaluate((el) => {
    const region = document.querySelector("#results, [data-results], main");
    return Boolean(region && (region === el || region.contains(el)));
  });
  expect(landedInResults).toBe(true);
});
