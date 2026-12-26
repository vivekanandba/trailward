/**
 * check-live-apis — weekly, advisory (spec 42 §A). Hits each real endpoint
 * ONCE and asserts only the shape we depend on, so upstream drift surfaces
 * before a data refresh bakes nothing and calls it an answer.
 *
 *   npm run check:live
 *
 * It never blocks a build. On drift it opens (or updates) a GitHub issue, and
 * closes it once every source answers in shape again,
 * because a red scheduled run is easy to scroll past and this repo already
 * routes things that need a human through Issues (spec 29).
 */
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { request } from "undici";
import { nodeIO, type BuildIO } from "./lib/buildIO";
import {
  PROBES,
  rangeIgnored,
  summariseProbes,
  driftIssueBody,
  DRIFT_ISSUE_TITLE,
  type Probe,
  type ProbeResult,
} from "./lib/livecheck";

const here = dirname(fileURLToPath(import.meta.url));
const UA = "TrailwardBot/0.1 (+https://github.com/vivekanandba/trailward; contract check)";
const TIMEOUT_MS = 30_000;

export interface LiveCheckDeps {
  fetchOne: (probe: Probe) => Promise<string | Buffer>;
  /** Files or updates the drift issue. Omitted off main and when there is no token. */
  fileIssue?: (title: string, body: string) => void;
  /** Closes the drift issue, if one is open. Omitted with fileIssue. */
  closeIssue?: (title: string) => void;
}

export async function runLiveCheck(
  io: BuildIO,
  deps: LiveCheckDeps,
  probes: Probe[] = PROBES,
  runUrl?: string,
): Promise<{ results: ProbeResult[]; drifted: number; filed: boolean; fileError?: string }> {
  const results: ProbeResult[] = [];
  for (const probe of probes) {
    try {
      results.push({ name: probe.name, verdict: probe.check(await deps.fetchOne(probe)) });
    } catch (err) {
      // A transport failure is NOT drift. Reporting "unknown" as "changed"
      // sends whoever reads this after a problem that does not exist
      // (CON-DATA-002, CON-VER-005).
      results.push({
        name: probe.name,
        verdict: { state: "unverified", detail: (err as Error).message },
      });
    }
  }

  const { text, drifted } = summariseProbes(results);
  io.log(text);

  let filed = false;
  let fileError: string | undefined;
  if (drifted.length > 0 && deps.fileIssue) {
    try {
      deps.fileIssue(DRIFT_ISSUE_TITLE, driftIssueBody(results, runUrl));
      filed = true;
    } catch (err) {
      // Swallowing this made the job green with drift detected and nothing
      // filed — indistinguishable from "all well", which is the precise
      // failure the issue exists to prevent. Say so where it will be read.
      fileError = (err as Error).message;
      io.log(`[live] DRIFT DETECTED BUT COULD NOT FILE AN ISSUE: ${fileError}`);
      io.log("[live] the drift report above is the only record of this run.");
    }
  }
  // Only when every source was seen in shape: one that could not be checked may
  // be the one that drifted (CON-DATA-002).
  if (results.length > 0 && results.every((r) => r.verdict.state === "ok") && deps.closeIssue) {
    try {
      deps.closeIssue(DRIFT_ISSUE_TITLE);
    } catch (err) {
      fileError = (err as Error).message;
      io.log(`[live] NO DRIFT, BUT COULD NOT CLOSE THE DRIFT ISSUE: ${fileError}`);
    }
  }
  return { results, drifted: drifted.length, filed, fileError };
}

/** One request, bounded, with the project's User-Agent. */
async function fetchOne(probe: Probe): Promise<string | Buffer> {
  const res = await request(probe.url, {
    method: probe.body ? "POST" : "GET",
    body: probe.body,
    headers: {
      "user-agent": UA,
      ...(probe.body ? { "content-type": "application/x-www-form-urlencoded" } : {}),
      // A range request where the contract is the first few bytes. S3 answers
      // 206 with just those bytes.
      ...(probe.rangeBytes ? { range: `bytes=0-${probe.rangeBytes - 1}` } : {}),
      ...probe.headers,
    },
    headersTimeout: TIMEOUT_MS,
    bodyTimeout: TIMEOUT_MS,
  });
  if (res.statusCode >= 400) {
    await res.body.dump();
    throw new Error(`HTTP ${res.statusCode}`);
  }
  if (rangeIgnored(probe, res.statusCode)) {
    console.log(`[live] ${probe.name}: range request ignored (HTTP ${res.statusCode})`);
  }
  return probe.binary ? Buffer.from(await res.body.arrayBuffer()) : await res.body.text();
}

/**
 * The real issue writers, or none. Only main's runs speak for production, so a
 * dispatch on a branch neither files nor closes (spec 10).
 */
export function alertDeps(
  env: NodeJS.ProcessEnv,
  runUrl?: string,
): Pick<LiveCheckDeps, "fileIssue" | "closeIssue"> {
  if (!env.GITHUB_TOKEN || env.GITHUB_REF !== "refs/heads/main") return {};
  // Both touch only an issue a bot filed under exactly this title.
  const report = (script: string, title: string, result: string, extra: NodeJS.ProcessEnv) =>
    void execFileSync("bash", [resolve(here, script), title, result], {
      stdio: "inherit",
      env: { ...env, GH_REPO: env.GITHUB_REPOSITORY, ...extra },
    });
  return {
    // The body already links the run.
    fileIssue: (title, MESSAGE) =>
      report("report-finding.sh", title, "failure", { MESSAGE, RUN_URL: "" }),
    closeIssue: (title) => report("report-failure.sh", title, "success", { RUN_URL: runUrl }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const runUrl =
    process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
      ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
      : undefined;
  runLiveCheck(
    nodeIO,
    {
      fetchOne,
      // Without a token there is nothing to file against; say so rather than
      // failing, since the report itself is still useful locally.
      ...alertDeps(process.env, runUrl),
    },
    PROBES,
    runUrl,
  )
    .then((r) => {
      if (r.drifted > 0 && !r.filed && !r.fileError) {
        console.log(
          "[live] drift detected, but not on main or no GITHUB_TOKEN — not filing an issue.",
        );
      }
      // ADVISORY by design: upstream reorganising its API is not something a
      // revert here can fix, and a red scheduled run trains everyone to ignore
      // the tab. The issue is the signal — so when the issue could NOT be
      // filed (or closed), the run is red: otherwise its reporter reads success and the
      // drift is recorded nowhere (spec 10).
      process.exit(r.fileError ? 1 : 0);
    })
    .catch((err) => {
      console.error(`[live] check itself failed: ${(err as Error).message}`);
      // Drift stays advisory (exit 0 above); a crash of the checker is not
      // drift, and must not read as "success" to the run's reporter, which
      // would close an open failure issue as recovered (spec 10).
      process.exit(1);
    });
}

export { fetchOne, here as scriptDir, resolve as resolvePath };
