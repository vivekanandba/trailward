import { describe, it, expect } from "vitest";
import type { Trek } from "../src/lib/trek";
import { memoryIO } from "./lib/buildIO";
import { runTidyData } from "./tidy-data";

const FILE = "/repo/src/data/treks.json";
const pin = (id: string, name: string, lat: number, extra: Partial<Trek> = {}): Trek => ({
  id,
  name,
  lat,
  lng: 73.8,
  tier: "discovery",
  sources: [`https://example.org/${id}`],
  verified: false,
  ...extra,
});
const repo = (treks: Trek[]) =>
  memoryIO({
    [FILE]: JSON.stringify(treks),
    "/repo/scripts/extra/india-extra-summits.json": JSON.stringify([
      { id: "5", fullId: "osmx-5", name: "Kalsubai", altNames: ["कळसूबाई"], lat: 19.6, lng: 73.8 },
    ]),
    "/repo/scripts/geonames/india-summits.json": "[]",
    "/repo/scripts/seed/not-hills.json": JSON.stringify([
      { id: "osm-9", name: "speed braker", reason: "a road hump" },
    ]),
    // The poorer of the two Kotas has the page, so it is the one kept.
    "/repo/scripts/pages/slugs.json": JSON.stringify({
      kota: { id: "gn-1", lat: 15, lng: 73.8, name: "kota" },
    }),
  });
const treks = (): Trek[] => [
  pin("osmx-5", "कळसूबाई", 19.6, { elevationM: 1646 }),
  pin("osm-9", "speed braker", 12),
  pin("gn-1", "Kota", 15),
  pin("wd-Q1", "Kota", 15.001, { landCover: "Bare / sparse" }),
  pin("wd-Q2", "Kota", 15.006),
];

describe("runTidyData (spec 31)", () => {
  it("applies the new names, removals and merges, and says each one", () => {
    const io = repo(treks());
    runTidyData(io, "/repo");
    const out = JSON.parse(io.files.get(FILE) as string) as Trek[];
    expect(out.map((t) => [t.id, t.name, t.altNames])).toEqual([
      ["osmx-5", "Kalsubai", ["कळसूबाई"]],
      ["gn-1", "Kota", undefined],
      ["wd-Q2", "Kota", undefined],
    ]);
    expect(out[0].elevationM).toBe(1646);
    expect(out[1].landCover).toBe("Bare / sparse");
    const log = io.logs.join("\n");
    expect(log).toContain("dropped\tosm-9\tspeed braker\ta road hump");
    expect(log).toContain("merged\twd-Q1\tinto gn-1\tKota\t111 m");
    expect(log).toContain("left apart\tgn-1\twd-Q2\tKota\t667 m");
  });

  it("writes the same file on a second run, and nothing on a dry run", () => {
    const io = repo(treks());
    runTidyData(io, "/repo", true);
    expect(io.files.get(FILE)).toBe(JSON.stringify(treks()));
    runTidyData(io, "/repo");
    const once = io.files.get(FILE);
    runTidyData(io, "/repo");
    expect(io.files.get(FILE)).toBe(once);
  });
});
