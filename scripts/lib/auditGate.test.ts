import { describe, expect, it } from "vitest";
import { advisoriesIn, exceptionProblems, judge } from "./auditGate";

// Trimmed from `npm audit --json` (npm 10.9.8) on this repo's own lockfile at
// 87ebb33, 2026-12-24: esbuild's advisory, reached through vite.
const report = {
  auditReportVersion: 2,
  vulnerabilities: {
    esbuild: {
      name: "esbuild",
      severity: "moderate",
      via: [
        {
          source: 1102341,
          name: "esbuild",
          dependency: "esbuild",
          title:
            "esbuild enables any website to send any requests to the development server and read the response",
          url: "https://github.com/advisories/GHSA-67mh-4wv8-2f99",
          severity: "moderate",
          range: "<=0.24.2",
        },
      ],
      effects: ["vite"],
    },
    vite: { name: "vite", severity: "moderate", via: ["esbuild"], effects: [] },
  },
};
const ID = "GHSA-67mh-4wv8-2f99";
const TODAY = "2026-12-24";
const exception = { id: ID, reason: "no fixed release", expires: "2027-01-31" };

describe("advisoriesIn (spec 42 §F)", () => {
  it("reads each advisory once, not once per package it reaches", () => {
    expect(advisoriesIn(report)).toMatchObject([
      { id: ID, package: "esbuild", severity: "moderate" },
    ]);
  });

  it("a clean report has none", () => {
    expect(advisoriesIn({ vulnerabilities: {} })).toEqual([]);
  });

  it("a registry failure is an error, neither clean nor vulnerable", () => {
    expect(() => advisoriesIn({ error: { code: "ENOLOCK", summary: "no lockfile" } })).toThrow(
      /ENOLOCK/,
    );
    // Captured from npm 10.9.8 against an unreachable registry, 2026-12-24.
    const down = {
      message: "request to http://127.0.0.1:9/ failed, reason: connect ECONNREFUSED 127.0.0.1:9",
      error: { summary: "", detail: "" },
    };
    expect(() => advisoriesIn(down)).toThrow(/ECONNREFUSED/);
    expect(() => advisoriesIn({ message: "503" })).toThrow(/no vulnerabilities field/);
    expect(() => advisoriesIn(null)).toThrow(/no vulnerabilities field/);
  });

  it("refuses an advisory whose severity it does not know, rather than dropping it", () => {
    const odd = {
      vulnerabilities: { x: { via: [{ url: "https://x/GHSA-1", severity: "dire" }] } },
    };
    expect(() => advisoriesIn(odd)).toThrow(/cannot read/);
  });
});

describe("judge", () => {
  const found = advisoriesIn(report);
  it("blocks at the level and above, and only reports what is below it", () => {
    expect(judge(found, "moderate", []).blocking).toHaveLength(1);
    expect(judge(found, "low", []).blocking).toHaveLength(1);
    expect(judge(found, "high", [])).toMatchObject({ blocking: [], below: [{ id: ID }] });
  });

  it("an exception excuses its own advisory and no other", () => {
    expect(judge(found, "low", [exception])).toMatchObject({
      blocking: [],
      excepted: [{ id: ID }],
    });
    expect(judge(found, "low", [{ ...exception, id: "GHSA-other" }]).blocking).toHaveLength(1);
  });
});

describe("exceptionProblems", () => {
  it("accepts a dated, reasoned exception through its last day", () => {
    expect(exceptionProblems([exception], TODAY)).toEqual([]);
    expect(exceptionProblems([exception], exception.expires)).toEqual([]);
  });

  it.each([
    ["the day after it expires", { ...exception, expires: "2026-12-23" }, /expired/],
    ["no reason", { ...exception, reason: " " }, /no reason/],
    ["no real date", { ...exception, expires: "when fixed" }, /not a YYYY-MM-DD/],
    ["an open-ended date", { ...exception, expires: "2030-01-01" }, /more than 90 days/],
    ["a package instead of an advisory", { ...exception, id: "esbuild" }, /one GHSA/],
  ])("refuses %s", (_, bad, message) => {
    expect(exceptionProblems([bad], TODAY).join()).toMatch(message);
  });
});
