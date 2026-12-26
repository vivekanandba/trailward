/**
 * The trek panel's code arrives on demand (spec 06, spec 44 R2). These need the
 * real build: the dev server has no chunks and no service worker. Runs in the
 * `static` project.
 */
import { test, expect, type Page } from "@playwright/test";
import { serveDeploys } from "./helpers/deploys";
import { stubApis, stubTiles } from "./helpers/deterministic";

const CHUNK = /\/assets\/TrekDetail-[^/]+\.js$/;
const content = (page: Page) => page.getByRole("link", { name: "Directions" });

test.beforeEach(async ({ page }) => {
  await stubTiles(page);
  await stubApis(page);
});

test("a trek opens offline though its code was never used online (spec 43 §A)", async ({
  page,
  context,
}) => {
  // A server that really stops: going offline in the browser alone left the
  // worker able to fetch the code. And the page's own preload is held off, so
  // only the worker's precache can help.
  const site = await serveDeploys("A");
  await page.addInitScript(() => {
    window.requestIdleCallback = () => 0;
  });
  try {
    await page.goto(site.url);
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await page.reload(); // a return visit: now the cells pass through the worker
    const row = page.locator("#results").getByText("Skandagiri");
    await expect(row).toBeVisible();
    const asked = await page.evaluate(() =>
      performance.getEntriesByType("resource").map((e) => e.name),
    );
    expect(asked.filter((url) => CHUNK.test(url))).toEqual([]);

    await context.setOffline(true);
    await site.close();
    await page.reload();
    await row.click();
    await expect(content(page)).toBeVisible();
  } finally {
    await context.setOffline(false);
    await site.close();
  }
});

test.describe("without a service worker", () => {
  test.use({ serviceWorkers: "block" });

  test("the panel's code is fetched before anyone opens a trek", async ({ page }) => {
    const fetched = page.waitForResponse((res) => CHUNK.test(res.url()));
    await page.goto("");
    expect((await fetched).status()).toBe(200);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("a chunk that is gone after a deploy says so, and never reloads by itself", async ({
    page,
  }) => {
    let loads = 0;
    page.on("load", () => loads++);
    await page.route(CHUNK, (route) => route.fulfill({ status: 404, body: "gone" }));
    await page.goto("");
    await page.locator("#results").getByText("Skandagiri").click();

    const dialog = page.getByRole("dialog", { name: "Skandagiri" });
    await expect(dialog.getByRole("status")).toContainText("didn't load");
    // The rest of the app is still there, and the page has loaded once.
    await expect(page.locator("#results")).toBeVisible();
    expect(loads).toBe(1);

    // The reload it offers comes back to the same trek, on the new build.
    await page.unroute(CHUNK);
    await dialog.getByRole("button", { name: "Reload the page" }).click();
    await expect(content(page)).toBeVisible();
    await expect(dialog).toBeVisible();
    expect(loads).toBe(2);
  });

  test("a link straight to a trek holds the panel's place while it loads", async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await page.route(CHUNK, async (route) => {
      await held;
      await route.continue();
    });
    await page.goto("?sel=skandagiri", { waitUntil: "commit" });
    const dialog = page.getByRole("dialog", { name: "Skandagiri" });
    await expect(dialog.getByRole("status")).toHaveText("Loading the details…");
    await expect(dialog).toBeFocused();
    const title = dialog.getByRole("heading", { name: "Skandagiri", level: 2 });
    const close = dialog.getByRole("button", { name: "Close details" });
    const boxes = async () => {
      const [d, t, c] = [
        await dialog.boundingBox(),
        await title.boundingBox(),
        await close.boundingBox(),
      ];
      return { dialog: d, title: { x: t!.x, y: t!.y }, close: c };
    };
    const before = await boxes();

    release();
    await expect(content(page)).toBeVisible();
    expect(await boxes()).toEqual(before);
    await expect(dialog).toBeFocused();
  });
});
