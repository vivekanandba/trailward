/**
 * The generated static surface (spec 35): trek pages, robots, sitemap.
 *
 * These files do not exist on the dev server — they are produced by
 * `npm run build`. This project therefore runs against `vite preview`, which
 * serves the real dist/ under the real /trailward/ base path, so base-path and
 * asset-resolution bugs surface here rather than in production.
 */
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { Trek } from "../src/lib/trek";
import { qualifyingTreks, widestTreks } from "../scripts/lib/pages";
import { SLUGS_FILE, readRegistry, slugsFromRegistry } from "../scripts/lib/slugs";
import { renderTrekPage } from "../scripts/lib/trekPage";
import { capturedTrek, stubPhotos } from "./helpers/deterministic";

test("a trek page serves its facts in the HTML, without JavaScript", async ({ page }) => {
  // JS off: a crawler that doesn't execute scripts, and a reader on a dead
  // signal, must both get the full page.
  const res = await page.goto("t/skandagiri/");
  expect(res?.status()).toBe(200);

  await expect(page.getByRole("heading", { level: 1, name: "Skandagiri" })).toBeVisible();
  const body = await page.locator("body").innerText();
  expect(body).toContain("1350 m");
  expect(body).toContain("Moderate");
  expect(body).toContain("Chikkaballapur");
});

test("the trek page's canonical is absolute and never doubles the base path", async ({ page }) => {
  await page.goto("t/skandagiri/");
  const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
  expect(canonical).toBe("https://vivekanandba.github.io/trailward/t/skandagiri/");
  expect(canonical).not.toContain("/trailward/trailward/");
  const ogUrl = await page.locator('meta[property="og:url"]').getAttribute("content");
  expect(ogUrl).toBe(canonical);
});

test("the trek page carries TouristAttraction structured data", async ({ page }) => {
  await page.goto("t/skandagiri/");
  const raw = await page.locator('script[type="application/ld+json"]').innerText();
  const ld = JSON.parse(raw) as { "@type": string; geo: { latitude: number } };
  expect(ld["@type"]).toBe("TouristAttraction");
  expect(ld.geo.latitude).toBeCloseTo(13.5021, 3);
});

test("every sampled page's JSON-LD url is its own canonical, as served (spec 44 R1)", async ({
  page,
}) => {
  // t/skandagiri/ above has slug == id, so it could never show this defect,
  // which shipped on 3,815 pages. The build lists one page of each kind whose
  // slug differs in version.json; check them as a crawler receives them.
  const version = (await (await page.request.get("version.json")).json()) as {
    jsonLdSample: string[];
  };
  expect(version.jsonLdSample.length).toBeGreaterThan(0);
  for (const path of version.jsonLdSample) {
    const res = await page.goto(path);
    // A missing page falls back to the SPA shell with a 200, so the status
    // alone proves nothing — but a non-200 is reported as what it is.
    expect(res?.status(), path).toBe(200);
    const expected = `https://vivekanandba.github.io/trailward/${path}`;
    // toHaveAttribute fails in the expect timeout naming the canonical, rather
    // than waiting out the whole test on a page that has none.
    await expect(page.locator('link[rel="canonical"]'), path).toHaveAttribute("href", expected);
    const raw = await page.locator('script[type="application/ld+json"]').innerText();
    expect((JSON.parse(raw) as { url: string }).url, path).toBe(expected);
  }
});

test("the map link deep-links into the live app and opens that trek", async ({ page }) => {
  await page.goto("t/skandagiri/");
  await page.getByRole("link", { name: /Open on the map/ }).click();
  // Lands on the app with the trek selected — the spec 30/33 deep-link
  // contract. The app then mirrors origin+filters into the URL, so `sel` may
  // be the first param or a later one; matching only `?sel=` raced that
  // rewrite and was flaky.
  await expect(page).toHaveURL(/[?&]sel=skandagiri\b/);
  await expect(page.getByRole("heading", { name: "Skandagiri" }).first()).toBeVisible();
});

test("robots.txt and the sitemap are served and agree with each other", async ({ page }) => {
  const robots = await page.goto("robots.txt");
  expect(robots?.status()).toBe(200);
  const robotsText = (await robots!.text()).trim();
  expect(robotsText).toContain("Sitemap: https://vivekanandba.github.io/trailward/sitemap.xml");
  // The data plane stays crawlable — blocking it would render an empty map.
  expect(robotsText).not.toMatch(/^Disallow: \/trailward\/data\//m);

  const sitemap = await page.goto("sitemap.xml");
  expect(sitemap?.status()).toBe(200);
  const xml = await sitemap!.text();
  expect(xml).toContain("<loc>https://vivekanandba.github.io/trailward/t/skandagiri/</loc>");
});

test("every sitemap trek URL resolves to a real page (no dead advertisements)", async ({
  page,
  request,
}) => {
  await page.goto("sitemap.xml");
  const xml = await page.locator("body").innerText();
  const locs = [...xml.matchAll(/https:\/\/vivekanandba\.github\.io\/trailward\/(t\/[^<\s]+)/g)]
    .map((m) => m[1])
    .slice(0, 25); // a sample: 3,886 round-trips would dominate the suite
  expect(locs.length).toBeGreaterThan(5);
  for (const path of locs) {
    const res = await request.get(path);
    expect(res.status(), `${path} should exist`).toBe(200);
  }
});

test("the content pages are served, single-h1, and canonically correct (spec 36)", async ({
  page,
}) => {
  for (const [slug, heading] of [
    ["about", /About Trailward/],
    ["sources", /Data sources and licences/],
    ["data", /The dataset/],
  ] as const) {
    const res = await page.goto(`${slug}/`);
    expect(res?.status(), slug).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    expect(await page.locator("h1").count(), slug).toBe(1);
    const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
    expect(canonical).toBe(`https://vivekanandba.github.io/trailward/${slug}/`);
  }
});

test("the sources page discharges the attribution obligation (spec 36)", async ({ page }) => {
  await page.goto("sources/");
  const body = await page.locator("body").innerText();
  // Every licence that REQUIRES attribution must name its source here.
  for (const required of ["GeoNames", "OpenStreetMap", "ESA WorldCover", "Open-Meteo"]) {
    expect(body, required).toContain(required);
  }
  for (const licence of ["CC-BY 4.0", "ODbL"]) {
    expect(body, licence).toContain(licence);
  }
  // And the licences must be linked, not merely named.
  await expect(page.getByRole("link", { name: /ODbL/ }).first()).toBeVisible();
});

test("the data page reports live counts, not prose (spec 36)", async ({ page }) => {
  await page.goto("data/");
  const body = await page.locator("body").innerText();
  expect(body).toMatch(/Total summits\s+[\d,]{6,}/);
  expect(body).toMatch(/Still unnamed\s+[\d,]{5,}/);
});

test("the app links to attribution — a licence obligation, not only an SEO page", async ({
  page,
}) => {
  await page.goto("./");
  const sources = page.getByRole("link", { name: /Sources & licences/ }).first();
  await expect(sources).toBeVisible();
  await sources.click();
  await expect(page).toHaveURL(/\/sources\//);
});

test("visual: a generated trek page", async ({ page }) => {
  // 3,886 of these ship and none was ever captured. One is the contract —
  // capturing all of them would be noise (spec 42 §C).
  //
  // The page the build's own renderer makes from the captured record, with the
  // built page's fonts: the built page shows live figures, which the weekly
  // refresh rewrites. The tests above read that one.
  await stubPhotos(page);
  const built = await (await page.request.get("t/skandagiri/")).text();
  const fonts = built.match(/@font-face\{[^}]*\}/g) ?? [];
  expect(fonts).toHaveLength(2);
  const body = renderTrekPage(capturedTrek("skandagiri"), "skandagiri", "2026-12-14").replace(
    "<style>",
    `<style>${fonts.join("")}`,
  );
  await page.route(/\/t\/skandagiri\/$/, (route) =>
    route.fulfill({ contentType: "text/html", body }),
  );
  await page.goto("t/skandagiri/");
  await expect(page.getByRole("heading", { level: 1, name: "Skandagiri" })).toBeVisible();
  // The photo is lazy: bring it in and wait until it has decoded, so the
  // capture never lands mid-load.
  const photo = page.locator("main img").first();
  await photo.scrollIntoViewIfNeeded();
  await expect(photo).toHaveJSProperty("complete", true);
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(256);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page).toHaveScreenshot("trek-page.png");
});

test("visual: the sources content page", async ({ page }) => {
  await page.goto("sources/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page).toHaveScreenshot("sources-page.png");
});

test("visual: the about content page", async ({ page }) => {
  await page.goto("about/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page).toHaveScreenshot("about-page.png");
});

test("no page scrolls sideways on a phone, whatever its longest string (spec 35)", async ({
  page,
}) => {
  // The pages with the longest strings in the dataset, chosen from the data so a
  // refresh that adds a longer one is tested too, plus the content pages.
  await stubPhotos(page);
  const pages = qualifyingTreks(JSON.parse(readFileSync("src/data/treks.json", "utf8")) as Trek[]);
  const slugs = slugsFromRegistry(pages, readRegistry(readFileSync(SLUGS_FILE, "utf8")));
  const sample = widestTreks(pages).map((t) => ({ path: `t/${slugs.get(t.id)!}/`, name: t.name }));
  expect(sample.length).toBeGreaterThan(5);
  for (const slug of ["about", "sources", "data"]) sample.push({ path: `${slug}/`, name: "" });

  const tooWide: string[] = [];
  for (const { path, name } of sample) {
    await page.goto(path);
    // A missing page falls back to the app with a 200: prove this is the page.
    await expect(page.locator('link[rel="canonical"]'), path).toHaveAttribute(
      "href",
      `https://vivekanandba.github.io/trailward/${path}`,
    );
    if (name) await expect(page.getByRole("heading", { level: 1 }), path).toHaveText(name);
    for (const width of [320, 393]) {
      await page.setViewportSize({ width, height: 800 });
      const actual = await page.evaluate(async () => {
        await document.fonts.ready;
        return document.documentElement.scrollWidth;
      });
      if (actual > width) tooWide.push(`${path} is ${actual}px wide at ${width}px`);
    }
  }
  expect(tooWide).toEqual([]);
});

test("a trek page prints as a field card (spec 44 R5)", async ({ page }) => {
  await page.goto("t/skandagiri/");
  await expect(page.locator(".print-only").first()).toBeHidden();
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".cta")).toBeHidden();
  await expect(page.locator(".back")).toBeHidden();
  await expect(
    page.getByText(/^Directions: https:\/\/www\.google\.com\/maps\/dir\//),
  ).toBeVisible();
  await expect(page.getByText(/^Data as of \d{4}-\d{2}-\d{2}\.$/)).toBeVisible();
  await expect(page.getByRole("cell", { name: /\d+°\d{2}′\d{2}″N/ })).toBeVisible();
});

// Spec 44 R10. vite preview never serves 404.html for a missing path, so the
// test serves the BUILT page at a missing URL, as GitHub Pages does.
async function servedAs404(page: import("@playwright/test").Page, url: RegExp) {
  const body = await (await page.request.get("404.html")).text();
  await page.route(url, (route) => route.fulfill({ status: 404, contentType: "text/html", body }));
}

test("a mistyped trek URL says so and offers the page that was meant (spec 44 R10)", async ({
  page,
}) => {
  await servedAs404(page, /\/t\/kumara-parvata\/$/);
  await page.goto("t/kumara-parvata/");
  await expect(
    page.getByRole("heading", { name: "There is no trek page at this address." }),
  ).toBeVisible();
  const link = page.getByRole("status").getByRole("link");
  await expect(link).toHaveAttribute("href", "/trailward/t/kumara-parvatha/");
  // It is not the app: no structured data naming the app's URL (spec 44 R1).
  await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(0);
});

test("any other missing path opens the app with its query (spec 44 R10)", async ({ page }) => {
  await servedAs404(page, /\/old\/path/);
  await page.goto("old/path?r=50#here");
  // The 404 page's job ends at handing the app its query: the app then writes
  // its own canonical state into the URL (urlState), keeping the radius.
  await expect(page).toHaveURL(/\/trailward\/\?(.*&)?r=50\b/);
  await expect(page).not.toHaveURL(/old\/path/);
});
