import { describe, it, expect } from "vitest";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { alertDeps, runLiveCheck } from "./check-live-apis";
import { memoryIO } from "./lib/buildIO";
import { DRIFT_ISSUE_TITLE, type Probe } from "./lib/livecheck";

const probe = (name: string, check: Probe["check"]): Probe => ({
  name,
  url: "https://overpass-api.de/api/interpreter",
  check,
});

const passing = probe("Good", () => ({ state: "ok", detail: "3 row(s)" }));
const drifting = probe("Changed", () => ({ state: "drift", detail: "no 'elements' array" }));

const filer = () => {
  const filed: Array<{ title: string; body: string }> = [];
  return { filed, fileIssue: (title: string, body: string) => filed.push({ title, body }) };
};

describe("runLiveCheck (spec 42 §A)", () => {
  it("reports every probe and files nothing when all are healthy", async () => {
    const io = memoryIO();
    const { filed, fileIssue } = filer();
    const out = await runLiveCheck(io, { fetchOne: async () => "{}", fileIssue }, [passing]);

    expect(out.drifted).toBe(0);
    expect(out.filed).toBe(false);
    expect(filed).toHaveLength(0);
    expect(io.logs.join("\n")).toContain("Good");
  });

  it("files ONE issue when a source has drifted, under the stable title", async () => {
    const { filed, fileIssue } = filer();
    const out = await runLiveCheck(memoryIO(), { fetchOne: async () => "{}", fileIssue }, [
      passing,
      drifting,
    ]);

    expect(out.drifted).toBe(1);
    expect(out.filed).toBe(true);
    expect(filed).toHaveLength(1);
    expect(filed[0].title).toBe(DRIFT_ISSUE_TITLE);
    expect(filed[0].body).toContain("no 'elements' array");
  });

  it("files a SINGLE issue even when several sources drift at once", async () => {
    // An outage that takes out three sources is one thing to look at, not
    // three threads.
    const { filed, fileIssue } = filer();
    await runLiveCheck(memoryIO(), { fetchOne: async () => "{}", fileIssue }, [
      drifting,
      probe("AlsoChanged", () => ({ state: "drift", detail: "no bindings" })),
      probe("ThirdChanged", () => ({ state: "drift", detail: "not a PNG" })),
    ]);
    expect(filed).toHaveLength(1);
    expect(filed[0].body).toContain("3 source(s)");
  });

  it("records a transport failure as UNVERIFIED and does not file", async () => {
    // "Could not tell" is not "changed". Filing an issue for a timeout trains
    // everyone to close them unread (CON-DATA-002, CON-VER-005).
    const io = memoryIO();
    const { filed, fileIssue } = filer();
    const out = await runLiveCheck(
      io,
      {
        fetchOne: async () => {
          throw new Error("ETIMEDOUT");
        },
        fileIssue,
      },
      [passing],
    );

    expect(out.drifted).toBe(0);
    expect(filed).toHaveLength(0);
    expect(io.logs.join("\n")).toContain("ETIMEDOUT");
    expect(io.logs.join("\n")).toContain("1 unverified");
  });

  it("keeps going after one source fails — a single outage hides nothing else", async () => {
    const io = memoryIO();
    let calls = 0;
    const out = await runLiveCheck(
      io,
      {
        fetchOne: async () => {
          calls++;
          if (calls === 1) throw new Error("ECONNRESET");
          return "{}";
        },
      },
      [passing, drifting, passing],
    );
    expect(out.results).toHaveLength(3);
    expect(calls).toBe(3);
  });

  it("says so LOUDLY when filing the issue fails, instead of going quietly green", async () => {
    // The first real drift filed nothing: `gh issue create --label upstream`
    // throws because that label does not exist, the CLI caught it and exited
    // 0, and the run was indistinguishable from "all well" — the exact
    // failure the issue exists to prevent.
    const io = memoryIO();
    const out = await runLiveCheck(
      io,
      {
        fetchOne: async () => "{}",
        fileIssue: () => {
          throw new Error("could not add label: 'upstream' not found");
        },
      },
      [drifting],
    );

    expect(out.drifted).toBe(1);
    expect(out.filed).toBe(false);
    expect(out.fileError).toMatch(/upstream/);
    const log = io.logs.join("\n");
    expect(log).toContain("COULD NOT FILE");
    // And the drift itself is still reported, since that log is now the only record.
    expect(log).toContain("no 'elements' array");
  });

  it("reports drift but does not file when no filer is wired (no token)", async () => {
    const out = await runLiveCheck(memoryIO(), { fetchOne: async () => "{}" }, [drifting]);
    expect(out.drifted).toBe(1);
    expect(out.filed).toBe(false);
  });

  // Issue #109: drift seen on 2026-11-18 was gone by December and the issue stayed open.
  const closer = () => {
    const closed: string[] = [];
    return { closed, closeIssue: (title: string) => void closed.push(title) };
  };

  it("closes the drift issue once every source answers in shape", async () => {
    const { closed, closeIssue } = closer();
    await runLiveCheck(memoryIO(), { fetchOne: async () => "{}", closeIssue }, [passing]);
    expect(closed).toEqual([DRIFT_ISSUE_TITLE]);
  });

  it("leaves the issue open while a source drifts or could not be checked", async () => {
    // The unchecked source may be the one that drifted (CON-DATA-002).
    const { closed, closeIssue } = closer();
    const io = memoryIO();
    await runLiveCheck(io, { fetchOne: async () => "{}", closeIssue }, [passing, drifting]);
    const fetchOne = async (p: Probe) => {
      if (p.name === "Down") throw new Error("HTTP 502");
      return "{}";
    };
    await runLiveCheck(io, { fetchOne, closeIssue }, [passing, probe("Down", passing.check)]);
    await runLiveCheck(io, { fetchOne, closeIssue }, []);
    expect(closed).toEqual([]);
  });

  it("says so when the recovered issue could not be closed", async () => {
    const closeIssue = () => {
      throw new Error("HTTP 403");
    };
    const io = memoryIO();
    const out = await runLiveCheck(io, { fetchOne: async () => "{}", closeIssue }, [passing]);
    expect(out.fileError).toMatch(/403/);
    expect(io.logs.join("\n")).toContain("COULD NOT CLOSE");
  });

  it("passes the run URL through so the issue links back to the evidence", async () => {
    const { filed, fileIssue } = filer();
    await runLiveCheck(
      memoryIO(),
      { fetchOne: async () => "{}", fileIssue },
      [drifting],
      "https://example/run/9",
    );
    expect(filed[0].body).toContain("https://example/run/9");
  });

  it("hands each probe its own body — one source's answer never judges another", async () => {
    const seen: string[] = [];
    await runLiveCheck(
      memoryIO(),
      {
        fetchOne: async (p) => {
          seen.push(p.name);
          return `body-for-${p.name}`;
        },
      },
      [
        probe("A", (b) => ({ state: b === "body-for-A" ? "ok" : "drift", detail: String(b) })),
        probe("B", (b) => ({ state: b === "body-for-B" ? "ok" : "drift", detail: String(b) })),
      ],
    );
    expect(seen).toEqual(["A", "B"]);
  });
});

describe("alertDeps — the real issue writer (spec 42 §A)", () => {
  const env = {
    GITHUB_TOKEN: "t",
    GITHUB_REPOSITORY: "o/r",
    GITHUB_REF: "refs/heads/main",
  };

  it("writes only for main: a branch's run says nothing about production", () => {
    expect(alertDeps({ ...env, GITHUB_REF: "refs/heads/x" })).toEqual({});
    expect(alertDeps({ ...env, GITHUB_TOKEN: "" })).toEqual({});
    expect(Object.keys(alertDeps(env)).sort()).toEqual(["closeIssue", "fileIssue"]);
  });

  it("comments on and closes only the issue a bot filed under its exact title", () => {
    const dir = mkdtempSync(join(tmpdir(), "live-alert-"));
    const open = [
      { number: 7, title: DRIFT_ISSUE_TITLE, user: { type: "User" } },
      { number: 109, title: DRIFT_ISSUE_TITLE, user: { type: "Bot" } },
    ];
    try {
      writeFileSync(join(dir, "issues"), JSON.stringify(open));
      writeFileSync(
        join(dir, "gh"),
        `#!/bin/bash\n[ "$1" = api ] && { jq -r "$5" "${dir}/issues"; exit; }\nprintf '%s\\n' "$*" >> "${dir}/calls"\n`,
      );
      chmodSync(join(dir, "gh"), 0o755);
      const deps = alertDeps({ ...env, PATH: `${dir}:${process.env.PATH}` }, "https://run/1");
      deps.fileIssue?.(DRIFT_ISSUE_TITLE, "drift, in run 1");
      deps.closeIssue?.(DRIFT_ISSUE_TITLE);
      expect(readFileSync(join(dir, "calls"), "utf8")).toBe(
        "issue comment 109 --body drift, in run 1\n" +
          "issue close 109 --comment Recovered: this run succeeded: https://run/1\n",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
