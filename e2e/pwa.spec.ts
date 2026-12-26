/**
 * The PWA (spec 43) — manifest, service worker, offline.
 *
 * Runs in the `static` project against a REAL production build served by
 * `vite preview` at the real base path. A service worker cannot be exercised
 * against the dev server: registration is deliberately production-only
 * (src/main.tsx), and the caching this asserts is about hashed assets and
 * generated files that only a build produces.
 *
 * Nothing here reads sw.js's source. Offline is proven by going offline.
 */
import { test, expect, type Page } from "@playwright/test";
import { serveDeploys } from "./helpers/deploys";

/** Resolve once the worker controlling this page is active. */
async function workerReady(page: Page): Promise<void> {
  await page.waitForFunction(
    async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      return Boolean(reg?.active);
    },
    undefined,
    { timeout: 20_000 },
  );
  // `controller` is what decides whether the NEXT navigation is intercepted.
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, {
    timeout: 20_000,
  });
}

test.describe("manifest", () => {
  test("parses, and every icon it names actually exists", async ({ page, request }) => {
    await page.goto("");
    const href = await page.locator('link[rel="manifest"]').getAttribute("href");
    expect(href).toBeTruthy();

    const res = await request.get(href!);
    expect(res.status()).toBe(200);
    const manifest = JSON.parse(await res.text()) as {
      id?: string;
      name: string;
      start_url: string;
      scope: string;
      display: string;
      icons: { src: string; sizes: string; purpose?: string }[];
    };

    // An install dialog is built from these. A promised icon that 404s is a
    // broken image in the one screen that asks someone to trust the app —
    // and nothing checked it before.
    //
    // Status alone proves nothing here: the SPA fallback answers ANY unknown
    // path with 200 text/html, so a misspelt icon reads as present. Measured:
    // /icons/nope.png → 200 text/html. The content type is the real assertion.
    expect(manifest.icons.length).toBeGreaterThan(0);
    for (const icon of manifest.icons) {
      const iconRes = await request.get(icon.src);
      expect(iconRes.status(), `${icon.src} (${icon.sizes})`).toBe(200);
      expect(iconRes.headers()["content-type"] ?? "", `${icon.src} is not an image`).toMatch(
        /^image\//,
      );
    }

    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("/trailward/");
    expect(manifest.scope).toBe("/trailward/");
    // Without an `id`, identity derives from start_url — changing that later
    // installs a SECOND app rather than updating this one (spec 43 §C).
    expect(manifest.id).toBeTruthy();
    // Android needs a maskable icon or it renders the icon in a white blob.
    expect(manifest.icons.some((i) => i.purpose?.includes("maskable"))).toBe(true);
    // 192 and 512 are the two sizes the install path actually requires.
    const sizes = manifest.icons.flatMap((i) => i.sizes.split(" "));
    for (const needed of ["192x192", "512x512"]) expect(sizes).toContain(needed);
  });

  test("declares the iOS standalone meta, which the manifest alone does not cover", async ({
    page,
  }) => {
    await page.goto("");
    await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute(
      "content",
      "yes",
    );
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  });
});

/** The build id a waiting worker reports, once one has finished installing. */
async function waitingBuild(page: Page): Promise<string> {
  // Polled from here: waitForFunction takes an async predicate's promise as
  // truthy, so it would not wait at all.
  await expect
    .poll(
      () =>
        page.evaluate(
          async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state,
        ),
      { timeout: 20_000 },
    )
    .toBe("installed");
  // The app asked first, on the statechange that made this true, and a worker
  // answers in order: once this resolves, the app has its answer.
  return page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const { port1, port2 } = new MessageChannel();
    const answer = new Promise<string>((resolve) => {
      port1.onmessage = (e) => resolve(e.data);
      // A worker replaced after we found it never answers: let the caller ask again.
      setTimeout(() => resolve("no answer"), 2000);
    });
    reg!.waiting!.postMessage("WHICH_BUILD", [port2]);
    return answer;
  });
}

const pageBuild = (page: Page) =>
  page.locator('meta[name="trailward-build"]').getAttribute("content");

/**
 * Watch from before the app starts, so a prompt that came and went still
 * counts. Starts afresh on every navigation.
 */
const watchForBanner = (page: Page) =>
  page.addInitScript(() => {
    const seen = window as unknown as { sawBanner: boolean };
    seen.sawBanner = false;
    new MutationObserver(() => {
      if (document.body?.textContent?.includes("A new version of Trailward")) {
        seen.sawBanner = true;
      }
    }).observe(document, { childList: true, subtree: true });
  });

const sawBanner = (page: Page) =>
  page.evaluate(() => (window as unknown as { sawBanner: boolean }).sawBanner);

/** Same worker, new URL: the browser installs it as an update, as a deploy would. */
const deployWorker = (page: Page) =>
  page.evaluate(async () => {
    await navigator.serviceWorker.register("/trailward/sw.js?deploy=2");
  });

test.describe("update prompt (spec 43 §B)", () => {
  const banner = (page: Page) => page.getByText("A new version of Trailward is ready.");

  test("a first-time visitor is not told there is a new version", async ({ page }) => {
    await watchForBanner(page);
    await page.goto("");
    await workerReady(page);
    await expect(page.getByText("Skandagiri")).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
    expect(await sawBanner(page)).toBe(false);
  });

  test("the built worker and the page carry the same build id", async ({ page }) => {
    // Unstamped, sw.js is the same bytes on every deploy and no update is found.
    await page.goto("");
    const id = await pageBuild(page);
    expect(id).toMatch(/^[0-9a-f]{12}$/);
    const worker = await (await page.request.get("sw.js")).text();
    expect(worker).toContain(`const BUILD = "${id}";`);
  });

  test("a page already on the new build is not prompted", async ({ page }) => {
    await page.goto("");
    await workerReady(page);
    await deployWorker(page);
    expect(await waitingBuild(page)).toBe(await pageBuild(page));
    await expect(banner(page)).toHaveCount(0);
  });

  test("a tab on the old build is prompted, and Reload brings the new one", async ({ page }) => {
    // The first visit reaches the network, not a worker, so it can be given a
    // page from an older build.
    await page.route("**/trailward/", async (route) => {
      const res = await route.fetch();
      const html = await res.text();
      const old = html.replace(/(name="trailward-build" content=")[^"]*/, "$1old");
      expect(old).not.toBe(html);
      await route.fulfill({ response: res, body: old });
    });
    await page.goto("");
    expect(await pageBuild(page)).toBe("old");
    await workerReady(page);
    await page.unroute("**/trailward/");

    await deployWorker(page);
    await expect(banner(page)).toBeVisible();
    await page.getByRole("button", { name: "Reload" }).click();
    await expect(page.locator('meta[name="trailward-build"]')).not.toHaveAttribute(
      "content",
      "old",
    );
    await workerReady(page);
    await expect(banner(page)).toHaveCount(0);
  });
});

test.describe("successive deploys (spec 43 §B)", () => {
  test("a page on the newest build is not prompted while an older update waits", async ({
    page,
  }) => {
    const site = await serveDeploys("A");
    try {
      await watchForBanner(page);
      await page.goto(site.url);
      await workerReady(page);

      site.deploy("B");
      await page.reload();
      expect(await waitingBuild(page)).toBe("B");

      site.deploy("C");
      await page.reload();
      expect(await pageBuild(page)).toBe("C");
      await expect.poll(() => waitingBuild(page), { timeout: 20_000 }).toBe("C");
      expect(await sawBanner(page)).toBe(false);
    } finally {
      await site.close();
    }
  });

  test("an update that fails half way leaves the app opening offline", async ({
    page,
    context,
  }) => {
    const site = await serveDeploys("A");
    try {
      await page.goto(site.url);
      await workerReady(page);

      site.deploy("B", { broken: true });
      await page.evaluate(async () => {
        await (await navigator.serviceWorker.getRegistration())!.update();
      });
      await expect.poll(() => site.refused()).toBeGreaterThan(0);
      await expect
        .poll(() =>
          page.evaluate(async () =>
            Boolean((await navigator.serviceWorker.getRegistration())!.installing),
          ),
        )
        .toBe(false);

      await context.setOffline(true);
      await page.goto(site.url);
      await expect(page.getByRole("heading", { name: "Trailward" })).toBeVisible();
      expect(await pageBuild(page)).toBe("A");
    } finally {
      await context.setOffline(false);
      await site.close();
    }
  });

  test("a visit whose new assets never arrive leaves the app opening offline", async ({
    page,
    context,
  }) => {
    // The visit itself puts the new shell in the browser's own cache, which
    // answers offline for as long as the host's max-age allows.
    const site = await serveDeploys("A");
    try {
      await page.goto(site.url);
      await workerReady(page);

      site.deploy("B", { broken: true });
      const link = `${site.url}?from=a-link`; // not opened before, so not held yet
      await page.goto(link);
      expect(await pageBuild(page)).toBe("B");
      await expect.poll(() => site.refused()).toBeGreaterThan(0);
      await expect
        .poll(() =>
          page.evaluate(async (url) => {
            const init: RequestInit = { cache: "only-if-cached", mode: "same-origin" };
            return (await fetch(url, init)).text();
          }, link),
        )
        .toContain('content="B"');

      await context.setOffline(true);
      await page.goto("about:blank");
      await page.goto(link);
      await expect(page.getByRole("heading", { name: "Trailward" })).toBeVisible();
      expect(await pageBuild(page)).toBe("A");
    } finally {
      await context.setOffline(false);
      await site.close();
    }
  });
});

test.describe("service worker", () => {
  test("registers and becomes the controller", async ({ page }) => {
    await page.goto("");
    await workerReady(page);
    const scope = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      return reg?.scope ?? "";
    });
    expect(scope).toContain("/trailward/");
  });

  test("the app still renders after going OFFLINE and reloading", async ({ page, context }) => {
    // The whole promise of an offline shell, asserted for the first time.
    await page.goto("");
    await expect(page.getByRole("heading", { name: "Trailward" })).toBeVisible();
    await workerReady(page);

    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.getByRole("heading", { name: "Trailward" })).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
  });

  test("a data cell viewed online is still served offline", async ({ page, context }) => {
    // Second visit on purpose. On a FIRST visit the page fetches its cells
    // before the worker controls it, so nothing it loaded passes through the
    // worker — the install handler precaches the cell index for exactly that
    // reason, but the honest scenario for cached cells is a return visit.
    await page.goto("");
    await workerReady(page);
    await page.reload();
    await expect(page.getByText("Skandagiri")).toBeVisible(); // cells, via the worker

    await context.setOffline(true);
    try {
      // Ask for a cell the page already pulled; the worker must answer it from
      // cache rather than letting the request fail. Status alone is not
      // enough — a cached HTML soft-404 is also a 200. Assert the shape.
      const body = await page.evaluate(async () => {
        const res = await fetch("/trailward/data/cells/index.json");
        return { status: res.status, text: (await res.text()).slice(0, 400) };
      });
      expect(body.status).toBe(200);
      // This one line is the test. An earlier version also JSON.parsed a
      // hand-sliced prefix, which evaluated to `{}` on BOTH the real and the
      // soft-404 path — an assertion that could not fail — and would have
      // thrown a SyntaxError the day index.json gained a key before `cells`,
      // reporting a parse error instead of the thing it was checking.
      expect(body.text, "must be the cell index, not an HTML soft-404").toContain('"cells"');
    } finally {
      await context.setOffline(false);
    }
  });

  test("version.json is NOT pinned in the cache — it says which build is live", async ({
    page,
  }) => {
    // It is same-origin, not under data/, and not a navigation, so it used to
    // fall into the cache-first branch and be frozen forever (spec 43 §A).
    await page.goto("");
    await workerReady(page);

    const status = await page.evaluate(async () => {
      const res = await fetch("/trailward/version.json", { cache: "no-store" });
      return res.status;
    });
    expect(status).toBe(200);

    const cached = await page.evaluate(async () => {
      const keys = await caches.keys();
      for (const k of keys) {
        const c = await caches.open(k);
        if (await c.match("/trailward/version.json", { ignoreVary: true })) return true;
      }
      return false;
    });
    expect(cached, "version.json must not be stored in any cache").toBe(false);
  });
});
