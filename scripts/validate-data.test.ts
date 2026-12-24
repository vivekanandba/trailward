import { describe, it, expect } from "vitest";
import { DEFECT_CEILINGS, runValidateData } from "./validate-data";
import { memoryIO } from "./lib/buildIO";

const P = "/repo/src/data/treks.json";
const valid = [
  {
    id: "skandagiri",
    name: "Skandagiri",
    lat: 13.5,
    lng: 77.69,
    tier: "curated",
    sources: ["https://en.wikipedia.org/wiki/Skandagiri"],
    verified: true,
  },
];

describe("validate-data run (spec 01/40 — the deploy gate)", () => {
  it("accepts a valid dataset and reports the count it actually validated", () => {
    const io = memoryIO({ [P]: JSON.stringify(valid) });
    expect(runValidateData(io, P)).toBe(1);
    expect(io.logs.join()).toContain("1 trek record");
  });

  it("fails when the dataset is missing — not silently zero records", () => {
    expect(() => runValidateData(memoryIO(), P)).toThrow(/missing/i);
  });

  it("fails on unparseable JSON, naming the file", () => {
    expect(() => runValidateData(memoryIO({ [P]: "{oops" }), P)).toThrow(/not valid JSON/i);
  });

  it("says a read FAILED rather than blaming the JSON (CON-VER-005)", () => {
    // A path that exists but cannot be read — a directory, or EACCES. With the
    // read inside the JSON try/catch this reported "is not valid JSON", which
    // sends whoever reads the CI log after a problem that does not exist.
    const io = memoryIO({ "/repo/data/treks.json": "[]" });
    expect(() => runValidateData(io, "/repo/data")).toThrow(/could not be read/i);
    expect(() => runValidateData(io, "/repo/data")).not.toThrow(/not valid JSON/i);
  });

  it("fails on an invalid record, surfacing the validator's reason", () => {
    const bad = [{ ...valid[0], lat: 999 }];
    expect(() => runValidateData(memoryIO({ [P]: JSON.stringify(bad) }), P)).toThrow(/lat/);
  });

  it("holds the known defects to their ceilings, and says when one can come down", () => {
    const pin = (id: string, name: string, extra = {}) => ({
      ...valid[0],
      id,
      name,
      tier: "discovery",
      verified: false,
      ...extra,
    });
    const run = (treks: unknown[], ceilings = { otherScript: 0, atOrBelowSea: 0, twins: 0 }) => {
      const io = memoryIO({ [P]: JSON.stringify(treks) });
      runValidateData(io, P, ceilings);
      return io.logs.join();
    };
    const kannada = [pin("osmx-1", "ಬೆಟ್ಟ")];
    expect(() => run(kannada)).toThrow(/1 name\(s\) with no Latin letters, at most 0/);
    expect(run(kannada, { ...DEFECT_CEILINGS, otherScript: 1 })).toContain("ok");
    expect(run([valid[0]], { otherScript: 1, atOrBelowSea: 0, twins: 0 })).toContain("lower");
    expect(() => run([pin("gn-1", "Sunk Rock", { elevationM: 0 })])).toThrow(/at or below 0 m/);
    expect(() => run([pin("gn-1", "Kota"), pin("wd-Q1", "Kota")])).toThrow(/same-named pair/);
    // A live OSM edit cannot stop the weekly refresh; two of its pins under one
    // name still can, because the pipeline merges those itself.
    expect(run([pin("osm-1", "ಬೆಟ್ಟ", { elevationM: 0 })])).toContain("ok");
  });

  it("refuses an email address in any photo credit, without printing it (spec 31)", () => {
    const photo = (attribution: string) => ({ url: "https://example.org/a.jpg", attribution });
    const run = (extra: object) =>
      runValidateData(memoryIO({ [P]: JSON.stringify([{ ...valid[0], ...extra }]) }), P);
    const clean = photo("Asha Rao, CC0");
    const leaky = photo("Asha Rao asha@example.org, CC0");
    expect(run({ image: clean, gallery: [clean] })).toBe(1);
    for (const extra of [{ image: leaky }, { image: clean, gallery: [clean, leaky] }]) {
      expect(() => run(extra)).toThrow(/email address in the photo credit of skandagiri/);
      expect(() => run(extra)).not.toThrow(/asha@/);
    }
  });

  it("fails on duplicate ids — two records claiming one summit", () => {
    const dupes = [valid[0], { ...valid[0] }];
    expect(() => runValidateData(memoryIO({ [P]: JSON.stringify(dupes) }), P)).toThrow(
      /duplicate/i,
    );
  });
});
