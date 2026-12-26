import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// The gate runs on what CI checks out: the merge commit of the PR into its base,
// two commits deep. Until 2026-12-24 the base was not in the clone and the
// script skipped, green, on every PR (spec 37).
const script = resolve(__dirname, "check-spec-discipline.sh");
let dir: string;

// Every GIT_* goes: from a hook they would point these commands at the real
// repository (CON-PROC-016).
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};

function git(...args: string[]) {
  const id = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"];
  const r = spawnSync("git", [...id, ...args], { cwd: join(dir, "repo"), env, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
}

function commit(files: string[]) {
  for (const f of files) {
    mkdirSync(dirname(join(dir, "repo", f)), { recursive: true });
    writeFileSync(join(dir, "repo", f), `${files.join()}\n`);
  }
  git("add", ...files);
  git("commit", "-qm", "c");
}

/** Merges a branch changing `files` into its base, clones as CI does, and runs the gate. */
function gate(files: string[], depth = 2) {
  git("checkout", "-qb", "feature");
  commit(files);
  git("checkout", "-q", "base");
  // The base moved on with an unspecified change: not this PR's to answer for.
  commit(["scripts/of-the-base.ts"]);
  git("merge", "-q", "--no-ff", "-m", "merge", "feature");
  const ci = join(dir, "ci");
  const clone = ["clone", "-q", "--depth", String(depth), `file://${join(dir, "repo")}`, ci];
  expect(spawnSync("git", clone, { env }).status).toBe(0);
  const r = spawnSync("bash", [script, "HEAD^1"], { cwd: ci, env, encoding: "utf8" });
  return { status: r.status, out: r.stdout };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "spec-gate-"));
  mkdirSync(join(dir, "repo"));
  git("init", "-q");
  git("checkout", "-qb", "base");
  commit(["README.md"]);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("check-spec-discipline.sh (spec 37)", () => {
  it("fails a pipeline change with no spec, naming only that PR's file", () => {
    const r = gate(["scripts/build-x.ts"]);
    expect(r.status).toBe(1);
    expect(r.out).toContain("scripts/build-x.ts");
    expect(r.out).not.toContain("of-the-base");
  });

  it("passes the same change with a spec", () => {
    expect(gate(["scripts/build-x.ts", "specs/01-x.md"]).status).toBe(0);
  });

  it("passes a change that needs no spec", () => {
    expect(gate(["src/App.tsx"]).status).toBe(0);
  });

  it("fails, never skips, when the base is not in the clone", () => {
    const r = gate(["scripts/build-x.ts"], 1);
    expect(r.status).toBe(1);
    expect(r.out).toContain("the spec check did not run");
  });
});
