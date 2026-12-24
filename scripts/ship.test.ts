import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// scripts/ship.sh's review-thread reads (issue #83). PRs #79 and #80 reached
// 101+ threads and the first-100 query reported "0 unresolved" with one open.
//
// fixtures/review-threads-pr79.jsonl is the real API's answer for PR #79,
// captured 2026-11-13 with `gh api graphql --paginate` (two pages, 108
// threads; comment bodies cut to 60 characters). The fake gh below serves
// those pages and runs the script's own --jq filter over each with jq, the
// way gh does; without --paginate it serves only the first page, as gh does.
const script = resolve(__dirname, "ship.sh");
const captured = readFileSync(resolve(__dirname, "fixtures/review-threads-pr79.jsonl"), "utf8")
  .trim()
  .split("\n")
  .map((l) => JSON.parse(l));

let dir: string;
let log: string;

const FAKE_GH = `#!/bin/bash
log="$FAKE_LOG"
case "$1 $2" in
  "repo view") echo vivekanandba/trailward; exit 0 ;;
  "pr checks")
    [ -n "\${FAKE_CHECKS_ERR:-}" ] && { echo "$FAKE_CHECKS_ERR" >&2; exit 1; }
    while [ $# -gt 0 ]; do [ "$1" = --jq ] && filter="$2"; shift; done
    jq -r "$filter" <<< "$FAKE_CHECKS"; exit ;;
  "pr view")
    case "$*" in
      *headRefOid*)
        # One head per read: the last of FAKE_HEADS is where the branch now is.
        n=$(cat "$log.reads" 2>/dev/null || echo 0); echo $((n+1)) > "$log.reads"
        heads=($FAKE_HEADS); [ "$n" -lt "\${#heads[@]}" ] || n=$((\${#heads[@]}-1))
        echo "\${heads[$n]:-}" ;;
      *"--json state "*)
        [ -n "\${FAKE_STATE_FAIL:-}" ] && { echo "HTTP 502" >&2; exit 1; }
        [ -e "$log" ] && grep -q "^merge" "$log" && echo MERGED || echo OPEN ;;
      *) echo "PR #79  mergeable=MERGEABLE" ;;
    esac
    exit 0 ;;
  "pr merge")
    match=""
    while [ $# -gt 0 ]; do [ "$1" = --match-head-commit ] && match="$2"; shift; done
    # GitHub refuses when the head is not the one named; unnamed, it takes any.
    heads=($FAKE_HEADS); now="\${heads[-1]}"
    [ -n "\${FAKE_MERGE_REFUSED:-}" ] && { echo "Pull request is not mergeable" >&2; exit 1; }
    [ -n "$match" ] && [ "$match" != "$now" ] && { echo "Head branch was modified" >&2; exit 1; }
    echo "merge $now" >> "$log"
    exit "\${FAKE_MERGE_RC:-0}" ;;
esac
[ "$1 $2" = "api graphql" ] || { echo "fake gh: unexpected $*" >&2; exit 2; }
shift 2
paginate=0 query="" filter="" id=""
while [ $# -gt 0 ]; do
  case "$1" in
    --paginate) paginate=1 ;;
    -f) query="\${2#query=}"; shift ;;
    -F) case "$2" in id=*) id="\${2#id=}" ;; esac; shift ;;
    --jq) filter="$2"; shift ;;
  esac
  shift
done
if [[ "$query" == *resolveReviewThread* ]]; then echo "resolve $id" >> "$log"; echo true; exit 0; fi
[ -n "\${FAKE_FAIL:-}" ] && { echo "HTTP 502" >&2; exit 1; }
n=0
while IFS= read -r page; do
  n=$((n+1))
  [ "$paginate" = 0 ] && [ "$n" -gt 1 ] && break
  if [ -n "$filter" ]; then jq -r "$filter" <<< "$page" || exit 1; else echo "$page"; fi
done < "$FAKE_PAGES"
`;

type Page = (typeof captured)[number];
const threads = (p: Page) => p.data.repository.pullRequest.reviewThreads;

function serve(pages: Page[]) {
  writeFileSync(join(dir, "pages.jsonl"), pages.map((p) => JSON.stringify(p)).join("\n") + "\n");
}

// The captured pages with one thread left open: the last one, past the 100th.
function lastThreadOpen(): { pages: Page[]; id: string } {
  const pages: Page[] = structuredClone(captured);
  const nodes = threads(pages[pages.length - 1]).nodes;
  nodes[nodes.length - 1].isResolved = false;
  return { pages, id: nodes[nodes.length - 1].id };
}

// The shape of `gh pr checks 113 --json bucket,name` (gh 2.76.2, 2026-12-24); the
// bucket names are the five `gh pr checks --help` lists. With --json gh exits 0
// whatever the buckets say.
const checks = (...buckets: string[]) =>
  JSON.stringify(buckets.map((bucket, i) => ({ bucket, name: `job-${i}` })));

const TESTED = "a".repeat(40);
const PUSHED = "b".repeat(40);

function ship(args: string[], extraEnv: Record<string, string> = {}) {
  const r = spawnSync("bash", [script, ...args], {
    env: {
      ...process.env,
      PATH: `${join(dir, "bin")}:${process.env.PATH}`,
      FAKE_LOG: log,
      FAKE_PAGES: join(dir, "pages.jsonl"),
      FAKE_CHECKS: checks("pass", "pass"),
      FAKE_HEADS: TESTED,
      ...extraEnv,
    },
    encoding: "utf8",
  });
  return { status: r.status, stdout: r.stdout.trim(), stderr: r.stderr };
}

const logged = () => (existsSync(log) ? readFileSync(log, "utf8") : "");

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ship-"));
  log = join(dir, "log");
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin", "gh"), FAKE_GH);
  chmodSync(join(dir, "bin", "gh"), 0o755);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("ship.sh review threads", () => {
  it("the captured PR really has more threads than one page holds", () => {
    expect(captured).toHaveLength(2);
    expect(threads(captured[0]).totalCount).toBe(108);
    expect(threads(captured[0]).pageInfo.hasNextPage).toBe(true);
  });

  it("counts an open thread past the 100th", () => {
    serve(lastThreadOpen().pages);
    const r = ship(["unresolved", "79"]);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toBe("1");
  });

  it("refuses to merge with an open thread past the 100th", () => {
    serve(lastThreadOpen().pages);
    const r = ship(["merge", "79"]);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/refusing to merge: 1 unresolved/);
    expect(logged()).not.toMatch(/merge/);
  });

  it("resolves an open thread past the 100th", () => {
    const { pages, id } = lastThreadOpen();
    serve(pages);
    const r = ship(["resolve-all", "79"]);
    expect(r.status, r.stderr).toBe(0);
    expect(logged()).toBe(`resolve ${id}\n`);
  });

  it("merges when every thread on every page is resolved", () => {
    serve(captured);
    expect(ship(["unresolved", "79"]).stdout).toBe("0");
    const r = ship(["merge", "79"]);
    expect(r.status, r.stderr).toBe(0);
    expect(logged()).toBe(`merge ${TESTED}\n`);
  });

  it("refuses to merge when the head moved while its checks were read", () => {
    serve(captured);
    const r = ship(["merge", "79"], { FAKE_HEADS: `${TESTED} ${PUSHED}` });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/moved from a{40} to b{40}/);
    expect(logged()).toBe("");
  });

  it("does not merge a commit pushed after the last look: gh is told which head was tested", () => {
    serve(captured);
    const r = ship(["merge", "79"], { FAKE_HEADS: `${TESTED} ${TESTED} ${PUSHED}` });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/was not merged: it is OPEN/);
    expect(logged()).toBe("");
  });

  it("refuses to merge when the head cannot be read", () => {
    serve(captured);
    const r = ship(["merge", "79"], { FAKE_HEADS: "" });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/could not read the head commit/);
    expect(logged()).toBe("");
  });

  // `--delete-branch` exits 1 when the branch is checked out in a worktree.
  it("reports a merge that happened although gh exited 1 afterwards", () => {
    serve(captured);
    const r = ship(["merge", "79"], { FAKE_MERGE_RC: "1" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("merged PR #79");
    expect(r.stderr).toMatch(/the branch may still exist/);
  });

  it("fails when the merge failed, or cannot be read back", () => {
    serve(captured);
    const refused = ship(["merge", "79"], { FAKE_MERGE_REFUSED: "1" });
    expect(refused.status).not.toBe(0);
    expect(refused.stdout).not.toContain("merged");
    const unread = ship(["merge", "79"], { FAKE_STATE_FAIL: "1" });
    expect(unread.status).not.toBe(0);
    expect(unread.stderr).toMatch(/check whether it merged/);
  });

  for (const bucket of ["fail", "pending", "cancel", "skipping"]) {
    it(`refuses to merge when one check is "${bucket}", naming it`, () => {
      serve(captured);
      const r = ship(["merge", "79"], { FAKE_CHECKS: checks("pass", bucket) });
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(new RegExp(`did not pass:\\n${bucket}\\tjob-1`));
      expect(logged()).toBe("");
    });
  }

  it("refuses to merge when every check was skipped, or none is listed", () => {
    serve(captured);
    for (const FAKE_CHECKS of [checks("skipping", "skipping"), "[]"]) {
      expect(ship(["merge", "79"], { FAKE_CHECKS }).status).not.toBe(0);
    }
    expect(logged()).toBe("");
  });

  // gh's own words, captured from `gh pr checks 2` on 2026-12-24; and an outage.
  for (const FAKE_CHECKS_ERR of [
    "no checks reported on the 'feat/core-lib' branch",
    "HTTP 502: Bad Gateway",
  ]) {
    it(`refuses to merge when gh says "${FAKE_CHECKS_ERR}"`, () => {
      serve(captured);
      const r = ship(["merge", "79"], { FAKE_CHECKS_ERR });
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain(FAKE_CHECKS_ERR);
      expect(r.stderr).toMatch(/refusing to merge: could not read/);
      expect(logged()).toBe("");
    });
  }

  // bash switches errexit off inside $(…): every command that reads the count
  // through a substitution must still stop, not carry on with "0".
  for (const cmd of ["unresolved", "status", "merge", "resolve-all"]) {
    it(`${cmd} fails, rather than reporting 0, when the threads cannot be read`, () => {
      serve(captured);
      const r = ship([cmd, "79"], { FAKE_FAIL: "1" });
      expect(r.status).not.toBe(0);
      expect(r.stdout).not.toMatch(/(^|: )0$/m);
      expect(r.stderr).toMatch(/could not read the review threads of PR #79/);
      expect(logged()).toBe("");
    });

    it(`${cmd} fails when the pages read do not add up to the PR's thread count`, () => {
      serve([captured[0]]); // the second page went missing
      const r = ship([cmd, "79"]);
      expect(r.status).not.toBe(0);
      expect(r.stdout).not.toMatch(/(^|: )0$/m);
      expect(r.stderr).toMatch(/read 100 of 108 review threads/);
      expect(logged()).toBe("");
    });
  }

  it("says the count changed, not that pages are missing, when a thread is added mid-read", () => {
    const pages: Page[] = structuredClone(captured);
    threads(pages[1]).totalCount = 109;
    serve(pages);
    const r = ship(["unresolved", "79"]);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/changed while it was read \(108 → 109\)/);
  });

  it("names the counts in the order they were read, so a deletion reads as one", () => {
    const pages: Page[] = structuredClone(captured);
    threads(pages[1]).totalCount = 107;
    serve(pages);
    expect(ship(["unresolved", "79"]).stderr).toMatch(/\(108 → 107\)/);
  });
});
