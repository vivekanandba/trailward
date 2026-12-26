import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// report-finding.sh keeps one issue for what a run FOUND (spec 37), against a
// fake `gh` that applies the script's --jq filter with jq, as gh itself would.
const script = resolve(__dirname, "report-finding.sh");
const TITLE = "Dead links in the data";
const bot = { type: "Bot" };
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "report-finding-"));
  writeFileSync(
    join(dir, "gh"),
    `#!/usr/bin/env bash
if [ "$1" = "api" ]; then
  for ((i=1; i<=$#; i++)); do if [ "\${!i}" = "--jq" ]; then j=$((i+1)); q="\${!j}"; fi; done
  jq -r "$q" "${dir}/issues.json"
  exit
fi
printf '%s\\n' "$*" >> "${dir}/calls"
`,
  );
  chmodSync(join(dir, "gh"), 0o755);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(open: object[], result: string, message = "1 link is dead") {
  writeFileSync(join(dir, "issues.json"), JSON.stringify(open));
  const r = spawnSync("bash", [script, TITLE, result], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      GH_REPO: "o/r",
      RUN_URL: "https://run/1",
      MESSAGE: message,
    },
  });
  const calls = join(dir, "calls");
  return { status: r.status, calls: existsSync(calls) ? readFileSync(calls, "utf8") : "" };
}

describe("report-finding.sh", () => {
  it("opens one issue holding the finding and the run", () => {
    expect(run([], "failure").calls).toBe(
      `issue create --title ${TITLE} --body 1 link is dead\n\nRun: https://run/1\n`,
    );
  });

  it("comments on the bot's open issue, never on a person's or a near title", () => {
    const open = [
      { number: 3, title: TITLE, user: { type: "User" } },
      { number: 4, title: `${TITLE} again`, user: bot },
      { number: 5, title: TITLE, user: bot },
    ];
    expect(run(open, "failure").calls).toMatch(/^issue comment 5 --body 1 link is dead/);
  });

  it("closes it when nothing is found any more", () => {
    const open = [
      { number: 3, title: TITLE, user: { type: "User" } },
      { number: 5, title: TITLE, user: bot },
    ];
    // With what the run could not check, which "recovered" alone would hide.
    expect(run(open, "success", "None. 9 behind a bot wall.").calls).toBe(
      "issue close 5 --comment None. 9 behind a bot wall.\n\nRun: https://run/1\n",
    );
    expect(run([], "success").status).toBe(0);
  });

  it("changes nothing on a run that could not tell", () => {
    expect(run([{ number: 5, title: TITLE, user: bot }], "skipped")).toEqual({
      status: 0,
      calls: "",
    });
  });

  it("refuses a missing verdict or an empty finding, posting nothing", () => {
    expect(run([], "")).toEqual({ status: 2, calls: "" });
    expect(run([], "failure", "")).toEqual({ status: 2, calls: "" });
  });
});
