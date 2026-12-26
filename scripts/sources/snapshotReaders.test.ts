import { beforeEach, describe, expect, it, vi } from "vitest";

// What each reader's own file holds, by basename; every other read is real.
const onDisk = vi.hoisted(() => new Map<string, string>());

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const planted = (p: unknown) => onDisk.get(String(p).split("/").pop()!);
  const readFileSync = ((p, ...rest) =>
    planted(p) ?? fs.readFileSync(p, ...rest)) as typeof fs.readFileSync;
  const existsSync: typeof fs.existsSync = (p) => planted(p) !== undefined || fs.existsSync(p);
  const mocked = { ...fs, readFileSync, existsSync };
  return { ...mocked, default: mocked };
});

// The readers cache what they load, so each case imports them afresh.
beforeEach(() => {
  onDisk.clear();
  vi.resetModules();
});

const READERS: Array<[file: string, read: () => Promise<unknown>]> = [
  ["india-summits.json", async () => (await import("./geonames")).geonamesSummitsAll()],
  ["india-extra-summits.json", async () => (await import("./extrasummits")).extraSummitsAll()],
  ["india-detected.json", async () => (await import("./detected")).detectedSummitsAll()],
  ["human-names.json", async () => (await import("./detected")).humanNames()],
];

describe("the readers discovery uses refuse a bad file (spec 31)", () => {
  it.each(READERS)("%s, truncated", async (file, read) => {
    onDisk.set(file, '[{"id":"1"},{"id');
    await expect(read()).rejects.toThrow(file);
  });

  it.each(READERS.slice(0, 3))("%s, with no usable record in it", async (file, read) => {
    onDisk.set(file, "[{}, null]");
    await expect(read()).rejects.toThrow(file);
  });

  it("drops an implausible detected summit, says so, and keeps the rest (spec 33)", async () => {
    const good = { id: "d", lat: 13, lng: 77, meanSlopeDeg: 20, reliefM: 300, elevationM: 900 };
    onDisk.set("india-detected.json", JSON.stringify([good, { ...good, meanSlopeDeg: 89 }]));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { detectedSummitsAll } = await import("./detected");
    expect(detectedSummitsAll()).toEqual([good]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/india-detected\.json.* 1 of 2 /));
    warn.mockRestore();
  });
});
