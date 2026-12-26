import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchElevations } from "./sources/elevation";
import { fetchPeaks } from "./sources/overpass";
import { detectedSummitsAll, humanNames } from "./sources/detected";
import { extraSummitsAll } from "./sources/extrasummits";
import { geonamesSummitsAll } from "./sources/geonames";
import { main } from "./discover-precompute";

// In a file of its own: these mocks would replace the real readers and fetchers
// for every test beside them.
vi.mock("node:fs", async (original) => ({
  ...(await original<typeof import("node:fs")>()),
  writeFileSync: vi.fn(),
}));
vi.mock("./sources/elevation", () => ({ fetchElevations: vi.fn() }));
vi.mock("./sources/overpass", () => ({ fetchPeaks: vi.fn(), fetchTourismPoints: vi.fn() }));
vi.mock("./sources/geonames", () => ({ geonamesSummitsAll: vi.fn(() => []) }));
vi.mock("./sources/extrasummits", () => ({ extraSummitsAll: vi.fn(() => []) }));
vi.mock("./sources/detected", () => ({
  detectedSummitsAll: vi.fn(() => []),
  humanNames: vi.fn(() => ({})),
}));

afterEach(() => vi.clearAllMocks());

describe("an unreadable snapshot stops the run before the hours of region work (spec 10)", () => {
  it.each([
    ["geonames", geonamesSummitsAll],
    ["extra", extraSummitsAll],
    ["detected", detectedSummitsAll],
    ["accepted names", humanNames],
  ])("%s", async (_name, reader) => {
    vi.mocked(reader).mockImplementationOnce(() => {
      throw new Error("snapshot unreadable");
    });
    await expect(main()).rejects.toThrow("snapshot unreadable");
    expect(fetchElevations).not.toHaveBeenCalled();
    expect(fetchPeaks).not.toHaveBeenCalled();
  });
});
