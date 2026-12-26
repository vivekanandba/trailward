import { describe, it, expect, vi } from "vitest";
import { memoryIO } from "./lib/buildIO";
import { runNameExtras } from "./name-extras";

const F = "/repo/extras.json";
const rows = [
  { id: "1", fullId: "osmx-1", name: "कळसूबाई", lat: 19.6, lng: 73.7, sourceUrl: "u" },
  { id: "2", fullId: "osmx-2", name: "Already Latin", lat: 19, lng: 73, sourceUrl: "u" },
  { id: "Q3", fullId: "wd-Q3", name: "बेनाम", lat: 18, lng: 73, sourceUrl: "u" },
];

describe("runNameExtras (spec 31)", () => {
  it("asks only for the OSM summits in another script, and rewrites their names", async () => {
    const io = memoryIO({ [F]: JSON.stringify(rows) });
    const ask = vi.fn(async () => ({
      elements: [{ id: 1, tags: { name: "कळसूबाई", "name:en": "Kalsubai" } }],
    }));
    await runNameExtras(io, F, ask);
    expect(ask).toHaveBeenCalledWith("[out:json][timeout:60];node(id:1);out;");
    expect(JSON.parse(io.files.get(F) as string)).toEqual([
      { ...rows[0], name: "Kalsubai", altNames: ["कळसूबाई"] },
      rows[1],
      rows[2],
    ]);
    expect(io.logs.join()).toContain("asked for 1, 1 answered, 1 still without one");
  });

  it("refuses an empty answer and leaves the file alone", async () => {
    const io = memoryIO({ [F]: JSON.stringify(rows) });
    await expect(runNameExtras(io, F, async () => ({ elements: [] }))).rejects.toThrow(/no nodes/);
    expect(io.files.get(F)).toBe(JSON.stringify(rows));
  });

  it("asks nothing when no OSM summit needs a name", async () => {
    const ask = vi.fn();
    await runNameExtras(memoryIO({ [F]: JSON.stringify(rows.slice(1)) }), F, ask);
    expect(ask).not.toHaveBeenCalled();
  });
});
