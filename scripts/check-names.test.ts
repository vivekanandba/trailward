import { describe, it, expect } from "vitest";
import type { DetectedSummit } from "./build-detect";
import { describeVerdict, namesToCheck, report } from "./check-names";
import type { Verdict } from "./sources/namecheck";

const summit = (id: string, inferredFrom?: string) =>
  ({ id, name: `Hill ${id}`, ...(inferredFrom ? { inferredFrom } : {}) }) as DetectedSummit;
const summits = [
  summit("a", "x"),
  summit("b"),
  summit("c", "x"),
  summit("d", "x"),
  summit("e", "x"),
];

describe("namesToCheck", () => {
  it("takes every community name, and an even, repeatable sample of the inferred ones", () => {
    const human = { a: { name: "Real Name", issue: 1 }, gone: { name: "Old Pin", issue: 2 } };
    expect(namesToCheck(summits, human, 0).map((s) => s.name)).toEqual(["Real Name", "Old Pin"]);
    expect(namesToCheck(summits, {}, 2).map((s) => s.pinId)).toEqual(["a", "d"]);
    expect(namesToCheck(summits, human, 99).map((s) => s.pinId)).toEqual([
      "a",
      "gone",
      "c",
      "d",
      "e",
    ]);
  });
});

describe("report", () => {
  const at = { source: "Wikidata" as const, url: "https://w/Q1", name: "N", distanceM: 1 };
  const verdicts: [Verdict, RegExp][] = [
    [
      { status: "corroborated", evidence: [{ ...at, checkedOn: "2026-12-24" }] },
      /N https:\/\/w\/Q1$/,
    ],
    [{ status: "contradicted", others: [at], matches: [] }, /N https:\/\/w\/Q1$/],
    [{ status: "too_new", matches: [at] }, /N https:\/\/w\/Q1$/],
    [{ status: "not_found", nearMisses: [{ ...at, why: "far" }] }, /Q1: far$/],
    [{ status: "could_not_check", unreachable: ["GeoNames"] }, /GeoNames$/],
  ];

  it.each(verdicts)("says what was found: %j", (v, line) => {
    const text = describeVerdict({ pinId: "a", name: "Hill" }, v);
    expect(text.startsWith(`${v.status}\ta\tHill\t`)).toBe(true);
    expect(text).toMatch(line);
  });

  it("counts every answer", async () => {
    const queue = verdicts.map(([v]) => v);
    const lines: string[] = [];
    const names = namesToCheck(summits, {}, 4);
    const counts = await report(
      names,
      () => Promise.resolve(queue.shift()!),
      (l) => lines.push(l),
    );
    expect(lines).toHaveLength(4);
    expect(counts).toEqual({ corroborated: 1, contradicted: 1, too_new: 1, not_found: 1 });
  });
});
