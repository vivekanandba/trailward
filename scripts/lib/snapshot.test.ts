import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readNames, readSnapshot } from "./snapshot";

// Each of these used to read as "no summits": discovery then built a dataset
// without the whole tier (spec 31).
let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "trailward-snapshot-"));
  file = join(dir, "summits.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("readSnapshot (spec 31)", () => {
  it("returns the committed records", () => {
    writeFileSync(file, '[{"id":"1","lat":13,"lng":77}]');
    expect(readSnapshot(file)).toEqual([{ id: "1", lat: 13, lng: 77 }]);
  });

  it.each([
    ["truncated", '[{"id":"1"},{"id'],
    ["not an array", '{"id":"1"}'],
    ["empty", "[]"],
  ])("refuses a file that is %s, naming it", (_what, body) => {
    writeFileSync(file, body);
    expect(() => readSnapshot(file)).toThrow(file);
  });

  it("refuses a missing file, naming it", () => {
    expect(() => readSnapshot(file)).toThrow(file);
  });
});

describe("readNames (spec 29, spec 31)", () => {
  it("reads as no names when the file does not exist: none has been accepted yet", () => {
    expect(readNames(file)).toEqual({});
  });

  it("returns the accepted names", () => {
    writeFileSync(file, '{"d12-1":{"name":"Hill","issue":4}}');
    expect(readNames(file)).toEqual({ "d12-1": { name: "Hill", issue: 4 } });
  });

  it.each([
    ["truncated", '{"d12-1":{"name'],
    ["an array", "[]"],
    ["null", "null"],
  ])("refuses a file that is %s: the names people gave would vanish", (_what, body) => {
    writeFileSync(file, body);
    expect(() => readNames(file)).toThrow(file);
  });
});
