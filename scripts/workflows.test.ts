import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { load } from "js-yaml";
import { serversFor } from "./lib/playwrightServers";

// Spec 42 §E. ubuntu-latest moved to 26.04 on its own schedule, Playwright
// 1.60 cannot install its browser dependencies there, and every e2e job and
// the deploy's e2e gate failed with no change in this repo. Screenshot
// baselines are also only valid on the image that rendered them.
const dir = resolve(__dirname, "../.github/workflows");

interface Job {
  "runs-on"?: unknown;
  uses?: string;
  steps?: {
    id?: string;
    run?: string;
    uses?: string;
    with?: Record<string, unknown>;
  }[];
}

const jobs = readdirSync(dir)
  .filter((f) => /\.ya?ml$/.test(f))
  .flatMap((f) => {
    const wf = load(readFileSync(resolve(dir, f), "utf8")) as { jobs?: Record<string, Job> };
    return Object.entries(wf.jobs ?? {}).map(([name, job]) => ({
      file: f,
      id: `${f}:${name}`,
      job,
    }));
  });

const SETUP = "./.github/actions/playwright-setup";

// Any step that installs or runs Playwright, however it is spelt: a command,
// an action, or the shared setup action.
const usesPlaywright = (job: Job): boolean =>
  (job.steps ?? []).some((s) => /playwright|npm run e2e/.test(`${s.run ?? ""} ${s.uses ?? ""}`));

const playwrightJobs = jobs.filter((j) => usesPlaywright(j.job));
// Whether a step's `run:` builds the static pages (issue #94): an npm script
// that builds them, a direct build script, or a Playwright run that starts the
// preview server. Playwright's own rules decide the last — `--project x y`,
// any case, wildcards — through the helper playwright.config.ts uses.
const PAGE_SCRIPTS = ["build", "e2e", "e2e:static", "build:pages", "build:sitemap"];
function buildsPages(run: string): boolean {
  return run.split(/&&|\|\||;|\n/).some((command) => {
    const argv = command
      .trim()
      .split(/\s+/)
      .map((a) => a.replace(/^["']|["']$/g, ""));
    if (argv.some((a) => /(^|\/)scripts\/build-(pages|sitemap)\.ts$/.test(a))) return true;
    const pw = argv.indexOf("playwright");
    if (pw >= 0 && argv[pw + 1] === "test") {
      return serversFor(argv.slice(pw + 2)).includes("preview");
    }
    const npm = argv.indexOf("npm");
    if (npm >= 0 && ["run", "run-script"].includes(argv[npm + 1])) {
      const script = argv.slice(npm + 2).find((a) => !a.startsWith("-"));
      return PAGE_SCRIPTS.includes(script ?? "");
    }
    return false;
  });
}

const action = load(
  readFileSync(resolve(__dirname, "../.github/actions/playwright-setup/action.yml"), "utf8"),
) as { runs: { steps: NonNullable<Job["steps"]> } };

describe("Playwright jobs run on one pinned image (spec 42 §E)", () => {
  it("are exactly the five it is about, so none drops out unnoticed", () => {
    expect(playwrightJobs.map((j) => j.id).sort()).toEqual([
      "ci.yml:e2e",
      "ci.yml:e2e-static",
      "deploy.yml:e2e",
      "deploy.yml:e2e-static",
      "visual-baselines.yml:baselines",
    ]);
  });

  it("each names one literal, versioned Ubuntu image", () => {
    // A substring ban on "latest" let `self-hosted`, a matrix or a repo
    // variable through; only a literal version pins the rendering.
    for (const { id, job } of playwrightJobs) {
      expect(job["runs-on"], id).toMatch(/^ubuntu-\d\d\.\d\d$/);
    }
  });

  it("all on the same image, the one that renders the screenshot baselines", () => {
    expect(new Set(playwrightJobs.map((j) => j.job["runs-on"])).size).toBe(1);
  });

  it("the shipped build and the checks run on the image the e2e gates use", () => {
    // Pinning only the Playwright jobs left the deploy's build on whatever
    // ubuntu-latest became that week.
    const image = playwrightJobs[0].job["runs-on"];
    // A job that calls a reusable workflow has no image of its own.
    const shipping = jobs
      .filter((j) => j.file === "ci.yml" || j.file === "deploy.yml")
      .filter((j) => j.job.uses === undefined);
    expect(shipping.filter((j) => j.job["runs-on"] !== image).map((j) => j.id)).toEqual([]);
  });

  it("each sets up browsers through the one shared action, after its checkout", () => {
    for (const { id, job } of playwrightJobs) {
      const steps = (job.steps ?? []).map((s) => s.uses ?? s.run ?? "");
      expect(
        steps.filter((s) => s === SETUP),
        id,
      ).toHaveLength(1);
      // A local action needs the repo checked out first; no checkout at all
      // must fail too (findIndex would return -1 and pass a bare comparison).
      const checkout = steps.findIndex((s) => s.startsWith("actions/checkout"));
      expect(checkout, `${id} has no checkout`).toBeGreaterThanOrEqual(0);
      expect(steps.indexOf(SETUP), id).toBeGreaterThan(checkout);

      expect(
        steps.some((s) => /playwright install/.test(s)),
        `${id} installs outside the action`,
      ).toBe(false);
    }
  });

  it("the shared action keys its cache on the OS release, read in a step before the cache", () => {
    // ${{ env.ImageOS }} is empty in an expression (env holds only
    // workflow-set variables), which made every key "playwright--<hash>".
    const steps = action.runs.steps;
    const image = steps.findIndex((s) => s.id === "image");
    const caches = steps
      .map((s, i) => [s, i] as const)
      .filter(([s]) => s.uses?.startsWith("actions/cache"));
    expect(caches.length).toBeGreaterThan(0);
    // /etc/os-release works on any Linux runner; ImageOS exists only on
    // GitHub's images, and ImageVersion moves weekly (it discarded the cache).
    expect(steps[image]?.run).toMatch(/\/etc\/os-release/);
    expect(steps[image]?.run).not.toMatch(/ImageVersion/);
    for (const [cache, i] of caches) {
      expect(i).toBeGreaterThan(image);
      expect(String(cache.with?.key)).toContain("${{ steps.image.outputs.os }}");
      expect(String(cache.with?.key)).not.toContain("env.");
    }
  });

  it("no CI run but the baseline generator updates snapshots", () => {
    // Otherwise every toHaveScreenshot rewrites its baseline and passes, and
    // the visual gate checks nothing.
    const pkg = JSON.parse(readFileSync(resolve(__dirname, "../package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    const updates = /(^|\s)(-u|--update-snapshots)(\s|=|$)/;
    for (const j of playwrightJobs.filter((j) => j.id !== "visual-baselines.yml:baselines")) {
      for (const st of j.job.steps ?? []) {
        const run = st.run ?? "";
        expect(run, j.id).not.toMatch(updates);
        for (const m of run.matchAll(/npm run ([\w:-]+)/g)) {
          expect(pkg.scripts[m[1]] ?? "", `${j.id} → ${m[1]}`).not.toMatch(updates);
        }
      }
    }
  });

  it("the baseline generator rewrites every screenshot, in the suite's two passes", () => {
    // Plain --update-snapshots means "changed": drift inside the tolerance was
    // never refreshed. And one pass with the static project starves the dev
    // server (playwright.config.ts), as npm run e2e avoids.
    const gen = playwrightJobs.find((j) => j.id === "visual-baselines.yml:baselines")!;
    const runs = (gen.job.steps ?? [])
      .map((s) => s.run ?? "")
      .filter((r) => /playwright test/.test(r));
    expect(runs).toHaveLength(2);
    for (const r of runs) expect(r).toMatch(/--update-snapshots=all\b/);
    expect(runs.filter((r) => /--project=static/.test(r))).toHaveLength(1);
    expect(runs.find((r) => /--project=static/.test(r))).not.toMatch(/--project=(chromium|mobile)/);
  });

  it("every job that builds the static pages gives them the data's date (spec 44 R5)", () => {
    // #89 updated CI and deploy but not the baseline workflow, whose static
    // pass then lost "Data as of" and failed for every branch. Since #94 the
    // date comes from one action, and the matcher covers every way a step can
    // build the pages: the build, the static project, or an unscoped run.
    const builds = jobs.filter(({ job }) =>
      (job.steps ?? []).some((st) => buildsPages(st.run ?? "")),
    );
    expect(builds.map((j) => j.id).sort()).toEqual(
      [
        "ci.yml:e2e-static",
        "deploy.yml:build",
        "deploy.yml:e2e-static",
        "visual-baselines.yml:baselines",
      ].sort(),
    );
    for (const { id, job } of builds) {
      const steps = job.steps ?? [];
      const checkout = steps.find((st) => st.uses?.startsWith("actions/checkout"));
      expect(checkout?.with?.["fetch-depth"], `${id} fetch-depth`).toBe(0);
      const at = steps.findIndex((st) => st.uses?.startsWith("actions/checkout"));
      const date = steps.findIndex((st) => st.uses === "./.github/actions/data-date");
      const build = steps.findIndex((st) => buildsPages(st.run ?? ""));
      expect(date, `${id} uses the data-date action`).toBeGreaterThanOrEqual(0);
      expect(date, `${id} reads the date after the checkout`).toBeGreaterThan(at);
      expect(date, `${id} reads the date before it builds`).toBeLessThan(build);
    }
  });

  it("the data's date is read in one place, never copied inline (issue #94)", () => {
    // Neither a shell line nor an env: mapping at any level may set it.
    const setters = readdirSync(dir)
      .filter((f) => /\.ya?ml$/.test(f))
      .filter((f) => /TRAILWARD_DATA_DATE\s*[=:]/.test(readFileSync(resolve(dir, f), "utf8")));
    expect(setters).toEqual([]);
  });

  it("the data-date action runs the tested script, and nothing excuses its failure", () => {
    const dateAction = load(
      readFileSync(resolve(__dirname, "../.github/actions/data-date/action.yml"), "utf8"),
    ) as { runs: { steps: (NonNullable<Job["steps"]>[number] & Record<string, unknown>)[] } };
    expect(dateAction.runs.steps.map((st) => st.run?.trim())).toEqual(["scripts/data-date.sh"]);
    for (const st of dateAction.runs.steps) expect(st["continue-on-error"]).toBeUndefined();
  });

  it("the matcher sees every way a step builds the pages", () => {
    // Asserted directly, so widening or narrowing it is a visible change.
    for (const yes of [
      "npm run build",
      "npm run e2e",
      "npm run e2e:static",
      "npm run build:pages",
      "npm run build:sitemap",
      "npx playwright test",
      "npx playwright test --project=static static.spec.ts",
      "npx playwright test --project static",
      "npx playwright test --project chromium static",
      "npx playwright test --project=Static",
      'npx playwright test --project="*"',
      "npx playwright test && npx playwright test --project=chromium",
      "npm run --silent build",
      "npm run-script build",
      "npx tsx scripts/build-pages.ts",
    ])
      expect(buildsPages(yes), yes).toBe(true);
    for (const no of [
      "npm run e2e:app",
      "npm run build:data",
      "npm run build:chunks",
      "npx playwright test --project=chromium --project=mobile visual.spec.ts",
    ])
      expect(buildsPages(no), no).toBe(false);
  });

  it("a scheduled data job lands through push-data.sh, one writer at a time (spec 10)", () => {
    // The 2026-11-07 refresh built and checked its data for 2.5 h, then lost
    // it to a rejected push; a bare rebase would have landed it unchecked on
    // a main that had since gained the slug registry.
    for (const f of ["refresh-data.yml", "apply-suggestions.yml"]) {
      const text = readFileSync(resolve(dir, f), "utf8");
      const wf = load(text) as { concurrency?: { group?: string } };
      expect(wf.concurrency?.group, `${f} concurrency`).toBe("data-writer");
      const runs = jobs
        .filter((j) => j.id.startsWith(`${f}:`))
        .flatMap((j) => j.job.steps ?? [])
        .map((st) => st.run ?? "");
      expect(
        runs.some((r) => /scripts\/push-data\.sh/.test(r)),
        f,
      ).toBe(true);
      expect(
        runs.filter((r) => /git push/.test(r)),
        `${f} pushes only via push-data.sh`,
      ).toEqual([]);
      // A token push starts no workflow: what landed is deployed by dispatch.
      const steps = jobs
        .filter((j) => j.id.startsWith(`${f}:`))
        .flatMap((j) => j.job.steps ?? []) as { run?: string; if?: string }[];
      const publish = steps.find((st) => /gh workflow run deploy\.yml/.test(st.run ?? ""));
      expect(publish, `${f} dispatches the deploy`).toBeDefined();
      expect(publish?.if, f).toMatch(/steps\.land\.outputs\.pushed == 'true'/);
      const perms = (wf as { permissions?: Record<string, string> }).permissions ?? {};
      expect(perms.actions, `${f} may dispatch the deploy`).toBe("write");
    }
  });

  it("a refresh that missed a region lands what it has, then ends red (spec 10)", () => {
    const steps = (jobs.find((j) => j.id === "refresh-data.yml:refresh")?.job.steps ?? []) as {
      id?: string;
      run?: string;
      if?: string;
      "continue-on-error"?: unknown;
    }[];
    const at = (re: RegExp) => steps.findIndex((st) => re.test(st.run ?? ""));
    const discovery = steps[at(/^npm run build:discovery$/)];
    expect(discovery?.id).toBe("discovery");
    const gate = steps.findIndex((st) => /outputs\.regions/.test(st.if ?? ""));
    // != 'complete', so a missing output is red too. Last, after the landing and
    // the publish, so failing discards no region that worked.
    expect(steps[gate]?.if).toBe("steps.discovery.outputs.regions != 'complete'");
    expect(steps[gate]?.run).toMatch(/^exit 1$/m);
    expect(steps[gate]?.["continue-on-error"]).toBeUndefined();
    expect(gate).toBe(steps.length - 1);
    expect(at(/check:refresh$/)).toBeLessThan(at(/push-data\.sh/));
    expect(at(/push-data\.sh/)).toBeLessThan(at(/gh workflow run deploy\.yml/));
  });

  it("a failed or cut-short deploy is reported, whichever job it was (spec 09)", () => {
    const { report, others } = (() => {
      const wf = load(readFileSync(resolve(dir, "deploy.yml"), "utf8")) as {
        jobs: Record<string, Record<string, unknown>>;
      };
      const { "report-failure": report, ...rest } = wf.jobs;
      return { report, others: Object.keys(rest) };
    })();
    expect(report?.uses).toBe("./.github/workflows/report-failure.yml");
    expect([...(report.needs as string[])].sort()).toEqual(others.sort());
    expect(report.if).toBe("always() && github.ref == 'refs/heads/main'");
    expect(report.permissions).toEqual({ contents: "read", issues: "write" });
    // A failed gate leaves verify-deploy skipped, which the reporter ignores.
    expect((report.with as { result: string }).result).toMatch(
      /^\$\{\{ contains\(needs\.\*\.result, 'failure'\) && 'failure' \|\| contains\(needs\.\*\.result, 'cancelled'\) && 'cancelled' \|\|/,
    );
  });

  it("CI runs the named e2e scripts, never `npm run e2e -- <flags>`", () => {
    // npm appends extra arguments only to the LAST command of a compound
    // script: `npm run e2e -- --project=static` ran the app suite, then static
    // mixed with the app projects in one pass.
    const passing = jobs.filter(({ job }) =>
      (job.steps ?? []).some((st) => /npm run e2e\s+--/.test(st.run ?? "")),
    );
    expect(passing.map((j) => j.id)).toEqual([]);
  });
});

describe("the suite cannot hide a flake (spec 42 §E, CON-VER-008)", () => {
  // Comments stripped, so a commented-out setting or call does not count.
  const code = (f: string) =>
    readFileSync(resolve(__dirname, "..", f), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|\s)\/\/.*$/gm, "$1");
  const config = code("playwright.config.ts");

  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = resolve(dir, n);
      return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") ? [p] : [];
    });

  it("fails a run in CI when a test passed only on retry", () => {
    expect(config).toMatch(/failOnFlakyTests:\s*!!process\.env\.CI/);
  });

  it("bounds an assertion's wait well above a cold mount under load", () => {
    // The expect block's own timeout, not one nested in toHaveScreenshot.
    const block = config.match(/expect:\s*\{\s*timeout:\s*([\d_]+)/)?.[1];
    expect(Number(block?.replace(/_/g, ""))).toBeGreaterThanOrEqual(15_000);
  });

  it("no explicit bound anywhere in e2e is tighter than that default", () => {
    // Every `timeout: N` in the e2e tree: assertions, expect.poll, waitFor.
    const tight = walk(resolve(__dirname, "../e2e")).flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/\btimeout:\s*([\d_]+)/g)]
        .map((m) => Number(m[1].replace(/_/g, "")))
        .filter((ms) => ms < 15_000)
        .map((ms) => `${f}: ${ms}`),
    );
    expect(tight).toEqual([]);
  });

  it("no e2e test sleeps for a fixed time before it looks", () => {
    // The one exception samples a count until it stops changing (settledCount).
    const sleeps = walk(resolve(__dirname, "../e2e")).flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/waitForTimeout\(.*/g)].map(
        (m) => `${relative(resolve(__dirname, ".."), f)}: ${m[0]}`,
      ),
    );
    expect(sleeps).toEqual(["e2e/smoke.spec.ts: waitForTimeout(250);"]);
  });

  describe("no screenshot renders the live data (spec 42 §C)", () => {
    const root = resolve(__dirname, "..");
    /** The tests of a spec file that take a screenshot, each up to its first one. */
    const shots = (f: string) =>
      code(f)
        .split(/^(?=test\()/m)
        .filter((t) => t.startsWith("test(") && t.includes("toHaveScreenshot("))
        .map((t) => ({
          name: t.match(/^test\("([^"]+)"/)![1],
          before: t.slice(0, t.indexOf("toHaveScreenshot(")),
        }));

    it("only the two files checked below take screenshots", () => {
      // A new one fails here until it is checked too.
      const files = walk(resolve(root, "e2e"))
        .map((f) => relative(root, f))
        .filter((f) => /toHaveScreenshot|toMatchSnapshot/.test(code(f)));
      expect(files.sort()).toEqual(["e2e/static.spec.ts", "e2e/visual.spec.ts"]);
    });

    it("every app screenshot opens its page through settled(), which stubs everything", () => {
      const visual = code("e2e/visual.spec.ts");
      expect(shots("e2e/visual.spec.ts").length).toBeGreaterThan(0);
      for (const { name, before } of shots("e2e/visual.spec.ts")) {
        expect(before, name).toContain("await settled(page, ");
      }
      expect(visual.match(/page\.goto\(/g)).toHaveLength(1);
      expect(visual).toMatch(/await deterministicPage\(page\);\s*await page\.goto\(/);
      const setup = code("e2e/helpers/deterministic.ts").match(
        /export async function deterministicPage[\s\S]*?\n\}/,
      )![0];
      for (const call of [
        "page.clock.install(",
        "stubTiles(",
        "stubApis(",
        "stubPhotos(",
        "stubData(",
      ]) {
        expect(setup).toContain(`await ${call}`);
      }
    });

    it("a static screenshot is of hand-written prose, or of a page made from the captured record", () => {
      const pages = shots("e2e/static.spec.ts").map(({ name, before }) => {
        const url = before.match(/await page\.goto\("([^"]+)"\)/)?.[1];
        if (url === "t/skandagiri/") {
          // The record is rendered, then served in place of the built page.
          expect(before, name).toMatch(
            /const body = renderTrekPage\(capturedTrek\("skandagiri"\)[\s\S]*await page\.route\(\/\\\/t\\\/skandagiri\\\/\$\/, \(route\) =>\s*route\.fulfill\(\{ contentType: "text\/html", body \}\),\s*\);\s*await page\.goto\(/,
          );
          expect(before, name).toContain("await stubPhotos(page);");
        }
        return url;
      });
      // sources/ and about/ are content/*.md: no refresh writes them.
      expect(pages).toEqual(["t/skandagiri/", "sources/", "about/"]);
    });
  });
});

// Spec 29: a suggestion is answered as applied only once its rename is on main.
describe("name suggestions are closed after landing (spec 29, issue #99)", () => {
  const steps = jobs
    .filter((j) => j.id.startsWith("apply-suggestions.yml:"))
    .flatMap((j) => j.job.steps ?? []) as {
    id?: string;
    run?: string;
    if?: string;
    env?: Record<string, string>;
  }[];
  const land = steps.findIndex((st) => st.id === "land");
  const apply = steps.findIndex((st) => /npm run apply:names/.test(st.run ?? ""));
  const close = steps.findIndex((st) => /npm run close:names/.test(st.run ?? ""));

  it("closes only after the landing step succeeded, on main, even if the deploy dispatch failed", () => {
    expect(land, "the landing step").toBeGreaterThanOrEqual(0);
    expect(close, "a step closes the applied issues").toBeGreaterThan(land);
    const cond = steps[close].if ?? "";
    expect(cond).toMatch(/^always\(\) && /);
    expect(cond).toMatch(/steps\.land\.outcome == 'success'/);
    expect(cond).toMatch(/github\.ref == 'refs\/heads\/main'/);
  });

  it("the apply and close steps name the same list file, in step env", () => {
    // A job-level env cannot read the runner context: the workflow would not start.
    expect(apply, "the apply:names step").toBeGreaterThanOrEqual(0);
    const file = steps[apply].env?.APPLIED_NAMES_FILE;
    expect(file).toMatch(/runner\.temp/);
    expect(steps[close].env?.APPLIED_NAMES_FILE).toBe(file);
    const jobEnv = jobs
      .filter((j) => j.id.startsWith("apply-suggestions.yml:"))
      .map((j) => JSON.stringify((j.job as { env?: unknown }).env ?? {}));
    for (const e of jobEnv) expect(e).not.toMatch(/runner\./);
  });
});

interface Workflow {
  on: Record<string, unknown>;
  permissions?: Record<string, string>;
  concurrency?: { group?: string; "cancel-in-progress"?: unknown };
  jobs: Record<string, WorkflowJob>;
}
interface WorkflowJob extends Job {
  steps?: (NonNullable<Job["steps"]>[number] & { env?: Record<string, string> })[];
  if?: string;
  needs?: string | string[];
  with?: Record<string, unknown>;
  permissions?: Record<string, string>;
  outputs?: Record<string, string>;
}
const workflow = (f: string) => load(readFileSync(resolve(dir, f), "utf8")) as Workflow;

describe("dead links reach a person (spec 37)", () => {
  const { permissions, jobs: all } = workflow("weekly-links.yml");

  it("the check hands its verdict to a job that files it under its own title", () => {
    const check = all.links.steps?.find((s) => s.id === "check");
    expect(check?.run).toBe("npm run check:links -- --all");
    expect(all.links.outputs).toEqual({
      result: "${{ steps.check.outputs.result }}",
      message: "${{ steps.check.outputs.message }}",
    });
    const report = all["report-dead-links"];
    expect(report.needs).toBe("links");
    // No always(): a crashed check has no verdict, and report-failure files that.
    expect(report.if).toBe("github.ref == 'refs/heads/main'");
    const step = report.steps?.find((s) => /report-finding\.sh/.test(s.run ?? ""));
    expect(step?.run).toBe('bash scripts/report-finding.sh "$DEAD_LINKS_TITLE" "$RESULT"');
    expect(step?.env).toMatchObject({
      RESULT: "${{ needs.links.outputs.result }}",
      MESSAGE: "${{ needs.links.outputs.message }}",
    });
  });

  it("only that job may write issues, and its own failure is reported", () => {
    // The hours-long job runs npm ci and reads the open web: no write token.
    expect(permissions).toEqual({ contents: "read" });
    // It reads the issue, to know which links must be seen alive before it closes.
    expect(all.links.permissions).toEqual({ contents: "read", issues: "read" });
    const check = all.links.steps?.find((s) => s.id === "check");
    expect(check?.env).toEqual({ GH_TOKEN: "${{ github.token }}" });
    const text = readFileSync(resolve(dir, "weekly-links.yml"), "utf8");
    expect((load(text) as { env: unknown }).env).toEqual({
      DEAD_LINKS_TITLE: "Dead links in the data",
      GH_REPO: "${{ github.repository }}",
    });
    expect(all["report-dead-links"].permissions).toEqual({ contents: "read", issues: "write" });
    expect(all["report-failure"].needs).toEqual(["links", "report-dead-links"]);
    expect(all["report-failure"].with?.result).toBe(
      "${{ needs.report-dead-links.result == 'failure' && 'failure' || needs.links.result }}",
    );
  });
});

describe("workflow hygiene", () => {
  it("a deploy is queued, never cancelled part-way (CON-PROC-017)", () => {
    // Run 43517791258 had published the site when a newer push cancelled its
    // verify-deploy, so nothing read that deploy back.
    const { concurrency, jobs: all } = workflow("deploy.yml");
    expect(concurrency).toEqual({ group: "pages", "cancel-in-progress": false });
    // Pinned together: always() reports a cancelled deploy, so if a newer push
    // could cancel a running one again, every superseded run would be an alarm.
    expect(all["report-failure"].if).toMatch(/^always\(\) &&/);
  });

  it("the reporter's own job runs in a cancelled run too (CON-OBS-002)", () => {
    expect(workflow("report-failure.yml").jobs.report.if).toBe("always()");
  });

  it("the baseline run needs no reporter: only a person can start it", () => {
    // GitHub emails whoever dispatched it. A schedule would need one (spec 10).
    expect(Object.keys(workflow("visual-baselines.yml").on)).toEqual(["workflow_dispatch"]);
  });

  it("only the job that publishes may write Pages or mint an identity token", () => {
    const wf = workflow("deploy.yml");
    expect(wf.permissions).toEqual({ contents: "read" });
    expect(wf.jobs.deploy.permissions).toEqual({ pages: "write", "id-token": "write" });
    const holders = Object.entries(wf.jobs)
      .filter(([, j]) =>
        /pages:write|id-token/.test(JSON.stringify(j.permissions ?? {}).replace(/"/g, "")),
      )
      .map(([n]) => n);
    expect(holders).toEqual(["deploy"]);
    // configure-pages reads the site's settings; job permissions replace the
    // workflow's, so the checkout needs contents spelt out.
    expect(wf.jobs.build.permissions).toEqual({ contents: "read", pages: "read" });
  });

  it("checkout and setup-node are the same version in every workflow", () => {
    for (const action of ["actions/checkout", "actions/setup-node"]) {
      const used = jobs.flatMap(({ job }) =>
        (job.steps ?? []).flatMap((s) => (s.uses?.startsWith(`${action}@`) ? [s.uses] : [])),
      );
      expect(new Set(used), action).toEqual(new Set([`${action}@v6`]));
    }
  });

  it("the spec gate is given the PR's base, and a clone that holds it (spec 37)", () => {
    // `origin/main` was not in the shallow clone, and the gate skipped on every PR.
    const steps = workflow("ci.yml").jobs.quality.steps ?? [];
    const run = steps.find((s) => /check-spec-discipline/.test(s.run ?? ""))?.run;
    expect(run).toBe("bash scripts/check-spec-discipline.sh HEAD^1");
    const checkout = steps.find((s) => s.uses?.startsWith("actions/checkout@"));
    expect(checkout?.with?.["fetch-depth"]).toBe(2);
    // HEAD^1 is the base only on a pull_request run's merge commit.
    expect(Object.keys(workflow("ci.yml").on)).toEqual(["pull_request"]);
  });

  it("CI runs on every pull request, whatever its base (CON-PROC-014)", () => {
    // `branches: [main]` ran nothing on a stacked PR, and an empty check list
    // looks like a repo without CI.
    const on = workflow("ci.yml").on;
    expect(Object.keys(on)).toContain("pull_request");
    expect(on.pull_request ?? {}).toEqual({});
  });
});
