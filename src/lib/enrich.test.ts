import { describe, it, expect, vi } from "vitest";
import {
  parseWildlife,
  parseVoyage,
  parseWikiTitle,
  parseWikiSummary,
  parseNominatimTown,
  fetchLiveEnrichment,
} from "./enrich";
import replies from "./__fixtures__/commons-nearby.json";

describe("parseWikiTitle / parseWikiSummary", () => {
  it("reads the nearest article title", () => {
    expect(parseWikiTitle({ query: { geosearch: [{ title: "Skandagiri" }] } })).toBe("Skandagiri");
    expect(parseWikiTitle({ query: { geosearch: [] } })).toBeUndefined();
  });

  it("returns a usable summary but drops disambiguation pages", () => {
    expect(parseWikiSummary({ extract: "A hill fort.", type: "standard" })).toBe("A hill fort.");
    expect(
      parseWikiSummary({ extract: "Foo may refer to", type: "disambiguation" }),
    ).toBeUndefined();
  });

  it("truncates a very long extract", () => {
    const out = parseWikiSummary({ extract: "x".repeat(600), type: "standard" })!;
    expect(out.length).toBeLessThanOrEqual(400);
    expect(out.endsWith("…")).toBe(true);
  });
});

describe("parseNominatimTown", () => {
  it("prefers town → village → city …", () => {
    expect(parseNominatimTown({ address: { city: "Bengaluru", county: "X" } })).toBe("Bengaluru");
    expect(parseNominatimTown({ address: { village: "Nandi" } })).toBe("Nandi");
    expect(parseNominatimTown({})).toBeUndefined();
  });
});

describe("fetchLiveEnrichment", () => {
  it("combines the three sources, chaining the summary off the article title", async () => {
    const getJson = vi.fn(async (url: string) => {
      if (url.includes("commons.wikimedia.org")) return replies.nandi.reply;
      if (url.includes("list=geosearch"))
        return { query: { geosearch: [{ title: "Nandi Hills" }] } };
      if (url.includes("en.wikipedia.org/api/rest_v1/page/summary/"))
        return { extract: "A popular hill station.", type: "standard" };
      if (url.includes("nominatim")) return { address: { town: "Nandi" } };
      if (url.includes("api.inaturalist.org"))
        return {
          total_results: 120,
          results: [{ taxon: { name: "Macaca radiata", preferred_common_name: "Bonnet Macaque" } }],
        };
      if (url.includes("wikivoyage.org/w/api.php"))
        return { query: { geosearch: [{ title: "Nandi Hills" }] } };
      if (url.includes("wikivoyage.org/api/rest_v1"))
        return { extract: "A hill station near Bangalore.", type: "standard" };
      return {};
    });
    const out = await fetchLiveEnrichment(13.37, 77.68, { getJson });
    expect(out.image?.attribution).toContain("Nearby photo");
    expect(out.failed).toEqual([]);
    expect(out.highlights).toBe("A popular hill station.");
    expect(out.nearestTown).toBe("Nandi");
    expect(out.wildlife).toEqual({ records: 120, species: [{ name: "Bonnet Macaque" }] });
    expect(out.voyage).toEqual({
      title: "Nandi Hills",
      url: "https://en.wikivoyage.org/wiki/Nandi_Hills",
      summary: "A hill station near Bangalore.",
    });
    // Summary URL was derived from the geosearch title.
    expect(getJson).toHaveBeenCalledWith(expect.stringContaining("summary/Nandi%20Hills"));
  });

  it("degrades to empty fields when a source fails or is empty", async () => {
    const getJson = vi.fn(async (url: string) => {
      if (url.includes("nominatim")) return { address: { village: "Solo" } };
      throw new Error("network");
    });
    const out = await fetchLiveEnrichment(1, 2, { getJson });
    out.failed.sort(); // they fail in no set order
    expect(out).toEqual({
      image: undefined,
      highlights: undefined,
      nearestTown: "Solo",
      wildlife: undefined,
      voyage: undefined,
      failed: ["photo", "summary", "voyage", "wildlife"],
    });
  });

  // Every source answers, with nothing, except the one under test.
  const quiet = (host: string, reply: () => unknown) =>
    vi.fn(async (url: string) => (url.includes(host) ? reply() : {}));
  const noWait = async () => {};

  it("tells found none from failed: an empty answer is an answer", async () => {
    const out = await fetchLiveEnrichment(27, 70.5, {
      getJson: quiet("commons.wikimedia.org", () => replies.empty.reply),
    });
    expect(out.image).toBeUndefined();
    expect(out.failed).toEqual([]);
  });

  it("counts a 200 that says too busy as failed, after one retry", async () => {
    const getJson = quiet("commons.wikimedia.org", () => replies.busy.reply);
    const out = await fetchLiveEnrichment(13.37, 77.68, { getJson, wait: noWait });
    expect(out.failed).toEqual(["photo"]);
    const asked = getJson.mock.calls.filter(([u]) => u.includes("commons.wikimedia.org"));
    expect(asked).toHaveLength(2);
  });

  it("uses the retry's answer when Commons was only briefly busy", async () => {
    const answers: unknown[] = [replies.busy.reply, replies.nandi.reply];
    const getJson = quiet("commons.wikimedia.org", () => answers.shift());
    const out = await fetchLiveEnrichment(13.37, 77.68, { getJson, wait: noWait });
    expect(out.image).toBeDefined();
    expect(out.failed).toEqual([]);
  });

  const commonsCalls = (getJson: ReturnType<typeof quiet>) =>
    getJson.mock.calls.filter(([u]) => u.includes("commons.wikimedia.org")).length;

  it("waits two seconds before asking a busy Commons again", async () => {
    vi.useFakeTimers();
    try {
      const getJson = quiet("commons.wikimedia.org", () => replies.busy.reply);
      const done = fetchLiveEnrichment(13.37, 77.68, { getJson });
      await vi.advanceTimersByTimeAsync(1999);
      expect(commonsCalls(getJson)).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(commonsCalls(getJson)).toBe(2);
      await done;
    } finally {
      vi.useRealTimers();
    }
  });

  it("delivers each source as it lands, not when the slowest does", async () => {
    let photo: (reply: unknown) => void = () => {};
    const getJson = vi.fn((url: string): Promise<unknown> => {
      if (url.includes("commons")) return new Promise((done) => (photo = done));
      if (url.includes("nominatim")) return Promise.resolve({ address: { town: "Nandi" } });
      if (url.includes("inaturalist")) return Promise.reject(new Error("503"));
      return Promise.resolve({});
    });
    const onPart = vi.fn();
    const done = fetchLiveEnrichment(13.37, 77.68, { getJson, onPart });
    await vi.waitFor(() => expect(onPart).toHaveBeenCalledTimes(4));
    const early = onPart.mock.lastCall![0];
    expect(early).toMatchObject({ nearestTown: "Nandi", failed: ["wildlife"] });
    expect(early.image).toBeUndefined();
    photo(replies.nandi.reply);
    expect((await done).image).toBeDefined();
    expect(onPart.mock.lastCall![0].image).toBeDefined();
    expect(early.image).toBeUndefined(); // each part is its own snapshot
  });

  it("asks nothing more once the pin is left", async () => {
    const left = new AbortController();
    const getJson = vi.fn(async (url: string) => {
      if (url.includes("commons.wikimedia.org")) return replies.busy.reply;
      // The article is found just as the reader leaves: its summary is not asked for.
      if (url.includes("en.wikipedia.org")) {
        await new Promise((done) => setTimeout(done));
        left.abort();
        return { query: { geosearch: [{ title: "Nandi Hills" }] } };
      }
      return {};
    });
    const out = await fetchLiveEnrichment(13.37, 77.68, {
      getJson,
      wait: () => new Promise((done) => setTimeout(done, 20)),
      signal: left.signal,
    });
    expect(commonsCalls(getJson)).toBe(1);
    expect(getJson.mock.calls.filter(([u]) => u.includes("page/summary"))).toEqual([]);
    expect(out.failed.sort()).toEqual(["photo", "summary"]); // so it is not remembered
  });

  it("keeps a travel guide whose summary failed, but marks it to be asked again", async () => {
    const getJson = vi.fn(async (url: string) => {
      if (url.includes("wikivoyage.org/w/api.php"))
        return { query: { geosearch: [{ title: "Nandi Hills" }] } };
      if (url.includes("wikivoyage.org/api/rest_v1")) throw new Error("503");
      return {};
    });
    const out = await fetchLiveEnrichment(13.37, 77.68, { getJson });
    expect(out.voyage?.title).toBe("Nandi Hills");
    expect(out.failed).toEqual(["voyage"]);
  });
});

describe("parseWildlife (iNaturalist)", () => {
  const obs = (sci: string, common?: string, photo?: string) => ({
    taxon: {
      name: sci,
      ...(common ? { preferred_common_name: common } : {}),
      ...(photo
        ? { default_photo: { square_url: photo, attribution: "(c) someone, CC BY-NC" } }
        : {}),
    },
  });

  it("prefers common names and carries the CC photo + attribution", () => {
    const w = parseWildlife({
      total_results: 494,
      results: [
        obs("Lycodon deccanensis", "Deccan Wolf Snake", "https://inat/sq.jpg"),
        obs("Lycodon deccanensis", "Deccan Wolf Snake", "https://inat/sq.jpg"), // dup collapses
        obs("Pellorneum ruficeps", undefined, undefined), // no common name → binomial
      ],
    })!;
    expect(w.records).toBe(494);
    expect(w.species).toEqual([
      {
        name: "Deccan Wolf Snake",
        photo: "https://inat/sq.jpg",
        attribution: "(c) someone, CC BY-NC",
      },
      { name: "Pellorneum ruficeps" },
    ]);
  });

  it("caps the list and tolerates junk input", () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      obs(`Genus sp${i}`, `Common ${i}`, undefined),
    );
    expect(parseWildlife({ total_results: 20, results: many }, 4)!.species).toHaveLength(4);
    expect(parseWildlife({})).toBeUndefined();
    expect(parseWildlife({ total_results: 0, results: [] })).toBeUndefined();
  });
});

describe("parseVoyage", () => {
  it("builds the article stub from a geosearch hit", () => {
    const v = parseVoyage({ query: { geosearch: [{ title: "Nandi Hills" }] } });
    expect(v).toEqual({
      title: "Nandi Hills",
      url: "https://en.wikivoyage.org/wiki/Nandi_Hills",
    });
  });

  it("returns undefined when nothing is nearby", () => {
    expect(parseVoyage({ query: { geosearch: [] } })).toBeUndefined();
  });
});
