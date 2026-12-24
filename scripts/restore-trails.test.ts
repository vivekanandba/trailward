import { describe, it, expect } from "vitest";
import { datasetVersions, findSightings, restore, runRestoreTrails } from "./restore-trails";
import { memoryIO } from "./lib/buildIO";
import type { Trek } from "../src/lib/trek";

const hill = (over: Partial<Trek> = {}): Trek => ({
  id: "osm-1",
  name: "Kudremukha",
  lat: 13.13,
  lng: 75.27,
  tier: "discovery",
  sources: ["https://www.openstreetmap.org/node/1"],
  verified: false,
  ...over,
});
const path = (lat: number): NonNullable<Trek["trail"]> => ({
  coords: [
    [lat, 75.27],
    [13.13, 75.27],
  ],
  lengthKm: 1,
  gainM: 100,
  profile: [800, 900],
});
const parking: NonNullable<Trek["pois"]> = [{ kind: "parking", lat: 13.1, lng: 75.2, distM: 90 }];

const back = (now: Trek, ...versions: [string, Trek[]][]): Trek =>
  restore(
    [now],
    findSightings(
      [now],
      versions.map(([day, treks]) => ({ day, treks })),
    ),
  )[0];

describe("restore-trails (spec 14)", () => {
  it("brings back the newest trail and POIs a record had", () => {
    const out = back(
      hill(),
      ["2026-08-01", [hill({ trail: path(13.1), pois: parking })]],
      ["2026-08-08", [hill({ trail: path(13.2) })]],
      ["2026-08-15", [hill()]],
    );
    expect(out.trail).toEqual({ ...path(13.2), seenOn: "2026-08-08" });
    expect(out.pois).toEqual([{ ...parking[0], seenOn: "2026-08-01" }]);
  });

  it("dates an unchanged trail from when it appeared, and a refetched one anew", () => {
    const has = [hill({ trail: path(13.1) })];
    expect(back(hill(), ["2026-08-01", has], ["2026-08-02", has]).trail?.seenOn).toBe("2026-08-01");
    const again = back(hill(), ["2026-08-01", has], ["2026-08-08", [hill()]], ["2026-08-15", has]);
    expect(again.trail?.seenOn).toBe("2026-08-15");
  });

  it("does not trust an id that pointed at another place", () => {
    const elsewhere = hill({ lat: 13.14, trail: path(13.1), pois: parking });
    const out = back(hill(), ["2026-08-01", [elsewhere]]);
    expect(out).toEqual(hill());
  });

  it("follows an id from before regions were dropped from it", () => {
    const old = hill({ id: "osm-1--bengaluru", trail: path(13.1) });
    expect(back(hill(), ["2026-07-22", [old]]).trail?.seenOn).toBe("2026-07-22");
  });

  it("dates what a record still has and never replaces it", () => {
    const now = hill({ trail: path(13.2), pois: parking });
    const out = back(now, ["2026-08-01", [hill({ trail: path(13.1) })]], ["2026-08-08", [now]]);
    expect(out.trail).toEqual({ ...path(13.2), seenOn: "2026-08-08" });
    expect(out.pois?.[0].seenOn).toBe("2026-08-08");
    // Uncommitted and not in history: left alone, undated.
    const fresh = hill({ trail: path(13.3) });
    expect(back(fresh, ["2026-08-01", [now]]).trail).toEqual(path(13.3));
  });

  it("changes nothing on a second run, even once its own commit is history", () => {
    const history: [string, Trek[]][] = [
      ["2026-08-01", [hill({ trail: path(13.1), pois: parking })]],
      ["2026-08-08", [hill()]],
    ];
    const once = back(hill(), ...history);
    expect(back(once, ...history, ["2026-12-24", [once]])).toEqual(once);
    // Nor would losing them again and restoring move the date.
    expect(back(hill(), ...history, ["2026-12-24", [once]])).toEqual(once);
  });

  it("reads versions oldest first and refuses a shallow clone", () => {
    const git = (args: string[]): string => {
      if (args[0] === "rev-parse") return "false\n";
      if (args[0] === "log") {
        expect(args).toContain("--reverse");
        return "aaa 1785542400\nbbb 1786147200\n";
      }
      return JSON.stringify([hill({ name: args[1] })]);
    };
    expect([...datasetVersions(git)].map((v) => [v.day, v.treks[0].name])).toEqual([
      ["2026-08-01", "aaa:src/data/treks.json"],
      ["2026-08-08", "bbb:src/data/treks.json"],
    ]);
    expect(() => [...datasetVersions(() => "true\n")]).toThrow(/shallow/);
  });

  it("names what came back, counts it, and refuses to write an invalid dataset", () => {
    const file = "/repo/src/data/treks.json";
    const io = memoryIO({ [file]: JSON.stringify([hill()]) });
    const version = (t: Trek) => [{ day: "2026-08-01", treks: [t] }];
    runRestoreTrails(io, "/repo", version(hill({ trail: path(13.1) })));
    expect(JSON.parse(io.files.get(file)!)[0].trail.seenOn).toBe("2026-08-01");
    expect(io.logs).toEqual([
      "[trails] osm-1 (Kudremukha): trail back, last seen 2026-08-01",
      "[trails] 1 records: trail 0 → 1, pois 0 → 0",
    ]);
    const bad = memoryIO({ [file]: JSON.stringify([hill()]) });
    const broken = hill({ trail: { ...path(13.1), lengthKm: -1 } });
    expect(() => runRestoreTrails(bad, "/repo", version(broken))).toThrow(/refusing to write/);
    expect(bad.files.get(file)).toBe(JSON.stringify([hill()]));
  });
});
