// @vitest-environment node
import { afterAll, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
const inRepo = (...args: string[]) =>
  git("-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args);
for (const n of ["one", "two"]) {
  writeFileSync(join(repo, n), `${n}\n`);
  inRepo("add", n);
  inRepo("commit", "-q", "-m", n);
}
// Neither has text to scan, and gitleaks counts neither.
inRepo("commit", "-q", "--allow-empty", "-m", "empty");
inRepo("mv", "one", "three");
inRepo("commit", "-q", "-m", "rename");

const finding = {
  RuleID: "github-pat",
  File: "a.txt",
  StartLine: 3,
  StartColumn: 7,
  Commit: "abc123",
  Fingerprint: "abc123:a.txt:github-pat:3",
  Match: "THE-MATCH",
  Secret: "THE-SECRET",
};
const EXCUSE = `${finding.Fingerprint}:7`; // gitleaks' fingerprint, then the column

function scan(stub: string, { cwd = repo, exceptions = [] as unknown, namesExit = "0" } = {}) {
  const list = join(root, "exceptions.json");
  writeFileSync(list, JSON.stringify(exceptions));
  const bin = join(root, "gitleaks");
  // "$report" is where the script asked for the report. `stdin` is the check of
  // file names, which finds the one that says SECRET-NAME.
  writeFileSync(
    bin,
    `#!/usr/bin/env bash\nif [ "$1" = stdin ]; then grep -q SECRET-NAME && exit 3; exit \${NAMES_EXIT:-0}; fi\necho "$@" > "\${0%/*}/args"\nwhile [ $# -gt 0 ]; do [ "$1" = --report-path ] && report="$2"; shift; done\n${stub}\n`,
  );
  chmodSync(bin, 0o755);
  const r = spawnSync("bash", [resolve(__dirname, "scan-secrets.sh")], {
    cwd,
    env: { ...env, GITLEAKS_BIN: bin, SECRET_EXCEPTIONS: list, NAMES_EXIT: namesExit },
    encoding: "utf8",
  });
  return { code: r.status, out: r.stdout + r.stderr };
}
const report = (r: unknown[]) => `echo '${JSON.stringify(r)}' > "$report"`;
// Captured from gitleaks 8.30.1 on 2026-12-24, with `git log` made to fail inside it.
const say = (...lines: string[]) => lines.map((l) => `echo '8:43PM ${l}' >&2`).join("; ");
const LOG = say("INF 2 commits scanned.", "INF scanned ~8 bytes (8 bytes) in 647ms");
const NO_LEAKS = "INF no leaks found";

describe("scan-secrets.sh (spec 42 §F)", () => {
  it("passes a history that was scanned and is clean", () => {
    const { code, out } = scan(`${LOG}; ${report([])}`);
    expect(out).toMatch(/No secrets found/);
    expect(code).toBe(0);
  });

  it("fails on a finding, naming where it is and never what it is", () => {
    const { code, out } = scan(`${LOG}; ${report([finding])}; exit 3`);
    expect(code).toBe(1);
    expect(out).toMatch(/github-pat {2}a\.txt:3:7 {2}abc123/);
    expect(out).not.toMatch(/THE-/);
  });

  it.each([
    ["gitleaks failed", `${LOG}; ${report([])}; exit 1`],
    ["gitleaks wrote no report", LOG],
    ["gitleaks printed no count", report([])],
    ["gitleaks reported findings but listed none", `${LOG}; ${report([])}; exit 3`],
    [
      "git failed inside gitleaks, which then exits 0",
      `${say("INF 0 commits scanned.", "INF scanned ~0 bytes (0) in 510ms", NO_LEAKS)}; ${report([])}`,
    ],
    [
      "git stopped partway through the history",
      `${say("INF 1 commits scanned.", "INF scanned ~1 bytes (1 bytes) in 614ms", NO_LEAKS)}; ${report([])}`,
    ],
    [
      "git reported an error after every commit was read",
      `${say("ERR [git] fatal: unable to read x", 'ERR error="stderr is not empty"')}; ${LOG}; ${report([])}`,
    ],
  ])("says the scan did not run when %s", (_, stub) => {
    const { code, out } = scan(stub);
    expect(out).toMatch(/did not run/);
    expect(code).toBe(2);
  });

  it("gives a committed file or comment no way to silence it, and reads merges", () => {
    scan(`${LOG}; ${report([])}`);
    const args = readFileSync(join(root, "args"), "utf8");
    // The git directory, not the checkout: .gitattributes, .gitleaks.toml and
    // .gitleaksignore are all read from the directory being scanned.
    expect(args).toMatch(/^git \S+\/repo\/\.git /);
    expect(args).toMatch(/ --config \S+ /);
    expect(args).toMatch(/ --gitleaks-ignore-path \S+ /);
    expect(args).toMatch(/ --ignore-gitleaks-allow /);
    expect(args).toMatch(/ --log-opts=-m [0-9a-f]{40} /);
  });

  it("excuses a recorded finding by fingerprint, says so, and excuses no other", () => {
    const exceptions = [{ fingerprint: EXCUSE, reason: "a documented sample" }];
    const one = scan(`${LOG}; ${report([finding])}; exit 3`, { exceptions });
    expect(one.out).toMatch(/excused.*github-pat {2}a\.txt:3:7 {2}abc123.*a documented sample/);
    expect(one.code).toBe(0);
    const other = { ...finding, File: "b.txt", Fingerprint: "abc123:b.txt:github-pat:3" };
    const two = scan(`${LOG}; ${report([finding, other])}; exit 3`, { exceptions });
    expect(two.out).toMatch(/::error::1 possible/);
    expect(two.code).toBe(1);
  });

  it("tells two secrets on one line apart, and counts one read twice once", () => {
    // They share gitleaks' fingerprint; a merge reports each once per parent.
    const beside = { ...finding, StartColumn: 50 };
    const stub = `${LOG}; ${report([finding, beside, finding, beside])}; exit 3`;
    expect(scan(stub).out).toMatch(/::error::2 possible/);
    const { code, out } = scan(stub, { exceptions: [{ fingerprint: EXCUSE, reason: "a sample" }] });
    expect(out).toMatch(/::error::1 possible/);
    expect(out).toMatch(/a\.txt:3:50 /);
    expect(code).toBe(1);
  });

  it("keeps a file name out of the log when the name is itself a secret", () => {
    const named = {
      ...finding,
      File: "keys/SECRET-NAME.txt",
      Fingerprint: "abc123:keys/SECRET-NAME.txt:github-pat:3",
    };
    const stub = `${LOG}; ${report([named])}; exit 3`;
    const found = scan(stub);
    expect(found.out).toMatch(/github-pat {2}\(file name withheld[^)]*\):3:7 {2}abc123/);
    expect(found.code).toBe(1);
    const exceptions = [{ fingerprint: `${named.Fingerprint}:7`, reason: "a sample" }];
    const excused = scan(stub, { exceptions });
    expect(excused.out).toMatch(/excused.*a sample/);
    expect(excused.code).toBe(0);
    expect(found.out + excused.out).not.toMatch(/SECRET-NAME/);
  });

  it("withholds the names when they could not be checked", () => {
    const stub = `${LOG}; ${report([finding])}; exit 3`;
    const { code, out } = scan(stub, { namesExit: "1" });
    expect(out).toMatch(/file name withheld/);
    expect(out).not.toMatch(/a\.txt/);
    expect(code).toBe(1);
  });

  it("does not call a history clean when no commit in it was scanned", () => {
    const empty = join(root, "empty");
    git("init", "-q", empty);
    const id = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
    git("-C", empty, ...id, "commit", "-q", "--allow-empty", "-m", "empty");
    const zero = say("INF 0 commits scanned.", NO_LEAKS);
    const { code, out } = scan(`${zero}; ${report([])}`, { cwd: empty });
    expect(out).toMatch(/did not run: gitleaks scanned 0 commits/);
    expect(code).toBe(2);
  });

  it("refuses an exception with no reason", () => {
    const exceptions = [{ fingerprint: finding.Fingerprint, reason: " " }];
    const { code, out } = scan(`${LOG}; ${report([finding])}; exit 3`, { exceptions });
    expect(out).toMatch(/reason/);
    expect(code).toBe(2);
  });

  it("refuses a shallow clone, whose missing history would read as clean", () => {
    const shallow = join(root, "shallow");
    git("clone", "-q", "--depth=1", `file://${repo}`, shallow);
    const { code, out } = scan(`${LOG}; ${report([])}`, { cwd: shallow });
    expect(out).toMatch(/shallow/);
    expect(code).toBe(2);
  });
});
