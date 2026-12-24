/**
 * check-links — the network shell around lib/linkcheck (spec 37).
 *
 * Advisory by design: it exits 0 even when links fail, because a third
 * party's outage must not block a merge. But an advisory step that merely goes
 * green is useless — nobody reads a passing log — so it writes its summary to
 * $GITHUB_STEP_SUMMARY where it is actually visible. A full run also writes
 * its dead links to $GITHUB_OUTPUT, which the workflow files as an issue: the
 * same three were in every summary for weeks and nobody read one.
 *
 *   npm run check:links            # sample the dataset's source URLs
 *   npm run check:links -- --all   # every distinct URL (slow)
 */
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { nodeIO, type BuildIO } from "./lib/buildIO";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import type { Trek } from "../src/lib/trek";
import {
  classifyLink,
  deadLinkVerdict,
  listedDead,
  summarise,
  type DeadLinkVerdict,
  type Result,
} from "./lib/linkcheck";

const here = dirname(fileURLToPath(import.meta.url));
const CONCURRENCY = 6;
const TIMEOUT_MS = 15_000;
// Some hosts reject default agents outright; a browser UA says nothing about
// us and gets an honest answer.
const UA =
  "Mozilla/5.0 (compatible; TrailwardLinkCheck/1.0; +https://vivekanandba.github.io/trailward/)";

/** Distinct external URLs referenced by the dataset and the content pages. */
export function collectUrls(treks: Trek[], contentSources: string[]): string[] {
  const urls = new Set<string>();
  for (const t of treks) {
    for (const s of t.sources ?? []) if (s.startsWith("https://")) urls.add(s);
    if (t.image?.url?.startsWith("https://")) urls.add(t.image.url);
    if (t.historicalNote?.url?.startsWith("https://")) urls.add(t.historicalNote.url);
  }
  for (const src of contentSources) {
    for (const m of src.matchAll(/https:\/\/[^\s)"'<>]+/g)) urls.add(m[0].replace(/[.,]$/, ""));
  }
  return [...urls];
}

/** One distinct host per URL family keeps a sample representative. */
export function sampleByHost(urls: string[], perHost: number): string[] {
  const seen = new Map<string, number>();
  const out: string[] = [];
  for (const u of urls) {
    let host: string;
    try {
      host = new URL(u).hostname;
    } catch {
      continue;
    }
    const n = seen.get(host) ?? 0;
    if (n >= perHost) continue;
    seen.set(host, n + 1);
    out.push(u);
  }
  return out;
}

export async function probe(url: string, doFetch: typeof fetch = fetch): Promise<Result> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    let res = await doFetch(url, {
      method: "HEAD",
      redirect: "follow",
      signal: controller.signal,
      headers: { "user-agent": UA },
    });
    // Plenty of hosts don't implement HEAD properly; fall back to GET.
    if (res.status === 405 || res.status === 501) {
      res = await doFetch(url, {
        method: "GET",
        redirect: "follow",
        signal: controller.signal,
        headers: { "user-agent": UA },
      });
    }
    const outcome = classifyLink({ url, finalUrl: res.url, status: res.status });
    return { url, outcome, status: res.status, finalUrl: res.url };
  } catch (err) {
    return {
      url,
      outcome: classifyLink({ url, finalUrl: "", status: 0, error: String(err) }),
      status: 0,
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface LinkCheckDeps {
  probe: (url: string) => Promise<Result>;
  /** Appends the run's report to the CI step summary, when there is one. */
  writeSummary?: (text: string) => void;
  /** The links the open dead-link issue lists; null when it cannot be told (lib/linkcheck). */
  listedBefore?: () => string[] | null;
  /** Hands the dead-link issue its verdict. Full runs only: a sample can miss the dead one. */
  writeVerdict?: (verdict: DeadLinkVerdict) => void;
}

/**
 * What the bot's open issue lists, [] when none is open. A read that fails
 * throws: "could not tell" would otherwise close the issue. Bot only, as in
 * report-failure.sh: anyone may comment on a public issue.
 */
export function readListed(env: NodeJS.ProcessEnv): string[] | null {
  const { DEAD_LINKS_TITLE: title, GH_REPO: repo } = env;
  if (!title || !repo) throw new Error("DEAD_LINKS_TITLE and GH_REPO are required on main");
  const gh = (path: string, jq: string) =>
    execFileSync("gh", ["api", "--paginate", `repos/${repo}/${path}`, "--jq", jq], {
      encoding: "utf8",
      env: { ...env, TITLE: title },
    })
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { number: number; body: string });
  const issues = gh(
    "issues?state=open&per_page=100",
    '.[] | select(.pull_request == null and .title == env.TITLE and .user.type == "Bot") | {number, body: (.body // "")} | tojson',
  );
  const lists = issues.map(({ number, body }) => {
    const comments = gh(
      `issues/${number}/comments?per_page=100`,
      '.[] | select(.user.type == "Bot") | {number: 0, body: (.body // "")} | tojson',
    );
    return listedDead([body, ...comments.map((c) => c.body)]);
  });
  return lists.some((l) => l === null) ? null : lists.flatMap((l) => l ?? []);
}

/** $GITHUB_OUTPUT's multi-line form; the delimiter must not occur in the message. */
export function githubOutput({ result, message }: DeadLinkVerdict, eof: string): string {
  return `result<<${eof}\n${result}\n${eof}\nmessage<<${eof}\n${message}\n${eof}\n`;
}

export async function runCheckLinks(
  io: BuildIO,
  root: string,
  deps: LinkCheckDeps,
  all = false,
): Promise<{ urls: number; checked: number; exitCode: number; text: string }> {
  const r = root.replace(/\/+$/, "");
  const treks = JSON.parse(io.readFile(`${r}/src/data/treks.json`)) as Trek[];
  // Derived, never a second hardcoded list: with ["about.md","sources.md"]
  // written out here, deleting content/about.md broke this and adding
  // content/faq.md meant its external links were never probed — which is
  // exactly the link rot this job exists to catch.
  const contentDir = `${r}/content`;
  const content = io
    .listDir(contentDir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => io.readFile(`${contentDir}/${f}`));

  const urls = collectUrls(treks, content);
  const targets = all ? urls : sampleByHost(urls, 8);
  io.log(`[links] ${urls.length} distinct URL(s); checking ${targets.length}…`);

  // Before the hours of probing, so a failed read is red at once.
  const before = all ? deps.listedBefore?.() : [];

  const results: Result[] = [];
  for (let i = 0; i < targets.length; i += CONCURRENCY) {
    results.push(
      ...(await Promise.all(targets.slice(i, i + CONCURRENCY).map((u) => deps.probe(u)))),
    );
  }

  const report = summarise(results);
  io.log(report.text);
  deps.writeSummary?.(report.text);
  if (all) deps.writeVerdict?.(deadLinkVerdict(results, before));
  return {
    urls: urls.length,
    checked: targets.length,
    exitCode: report.exitCode,
    text: report.text,
  };
}

// Only run when invoked as a CLI — importing this module (tests) must not
// hit the network, mirroring the guard in discover-precompute.ts.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCheckLinks(
    nodeIO,
    resolve(here, ".."),
    {
      probe: (url) => probe(url),
      writeSummary: (text) => {
        const summaryFile = process.env.GITHUB_STEP_SUMMARY;
        if (summaryFile) {
          appendFileSync(
            summaryFile,
            `### External link check\n\n\`\`\`\n${text}\n\`\`\`\n`,
            "utf8",
          );
        }
      },
      // Only main's runs file, so only they need to know (weekly-links.yml).
      ...(process.env.GITHUB_REF === "refs/heads/main" && {
        listedBefore: () => readListed(process.env),
      }),
      writeVerdict: (verdict) => {
        const outputFile = process.env.GITHUB_OUTPUT;
        if (outputFile) appendFileSync(outputFile, githubOutput(verdict, randomUUID()), "utf8");
      },
    },
    process.argv.includes("--all"),
  )
    .then((r) => process.exit(r.exitCode))
    .catch((err) => {
      console.error((err as Error).message);
      // A crash is not advice: exit red, so the scheduled run's reporter files
      // it instead of reading "success" and closing an open issue (spec 10).
      // Dead links themselves stay advisory (exitCode above).
      process.exit(1);
    });
}
