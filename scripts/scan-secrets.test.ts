// @vitest-environment node
import { afterAll, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Spec 42 §F: every way the scan can end is told apart. gitleaks itself is a
// stub here (CI runs the real one); the repository is real, and built without
// git's hook environment, which would point it at this checkout (CON-PROC-016).
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
const root = mkdtempSync(join(tmpdir(), "scan-secrets-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const repo = join(root, "repo");
const git = (...args: string[]) => execFileSync("git", args, { env, stdio: "pipe" });
git("init", "-q", repo);
for (const n of ["one", "two"]) {
  git(
    "-C",
    repo,
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@example.com",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    n,
  );
}

const finding = {
  RuleID: "github-pat",
  File: "a.txt",
  StartLine: 3,
  Commit: "abc123",
  Match: "THE-MATCH",
  Secret: "THE-SECRET",
};

function scan(stub: string, cwd = repo) {
  const bin = join(root, "gitleaks");
  // "$report" is where the script asked for the report.
  writeFileSync(
    bin,
    `#!/usr/bin/env bash\nwhile [ $# -gt 0 ]; do [ "$1" = --report-path ] && report="$2"; shift; done\n${stub}\n`,
  );
  chmodSync(bin, 0o755);
  const r = spawnSync("bash", [resolve(__dirname, "scan-secrets.sh")], {
    cwd,
    env: { ...env, GITLEAKS_BIN: bin },
    encoding: "utf8",
  });
  return { code: r.status, out: r.stdout + r.stderr };
}
const report = (r: unknown[]) => `echo '${JSON.stringify(r)}' > "$report"`;
const LOG = `echo "2 commits scanned." >&2`;

describe("scan-secrets.sh (spec 42 §F)", () => {
  it("passes a history that was scanned and is clean", () => {
    const { code, out } = scan(`${LOG}; ${report([])}`);
    expect(out).toMatch(/No secrets found/);
    expect(code).toBe(0);
  });

  it("fails on a finding, naming where it is and never what it is", () => {
    const { code, out } = scan(`${LOG}; ${report([finding])}; exit 3`);
    expect(code).toBe(1);
    expect(out).toMatch(/github-pat {2}a\.txt:3 {2}abc123/);
    expect(out).not.toMatch(/THE-/);
  });

  it.each([
    ["gitleaks failed", `${LOG}; ${report([])}; exit 1`],
    ["gitleaks wrote no report", LOG],
    ["gitleaks read no commits", report([])],
  ])("says the scan did not run when %s", (_, stub) => {
    const { code, out } = scan(stub);
    expect(out).toMatch(/did not run/);
    expect(code).toBe(2);
  });

  it("refuses a shallow clone, whose missing history would read as clean", () => {
    const shallow = join(root, "shallow");
    git("clone", "-q", "--depth=1", `file://${repo}`, shallow);
    const { code, out } = scan(`${LOG}; ${report([])}`, shallow);
    expect(out).toMatch(/shallow/);
    expect(code).toBe(2);
  });
});
