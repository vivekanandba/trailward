import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi } from "vitest";
import {
  askAgainWhileBusy,
  assessName,
  checkName,
  linkedIds,
  NO_LINKS,
  overpassQuery,
  parseArticles,
  parseEntities,
  parseItemIds,
  parseOsm,
  type NameCheckIO,
  type PlaceRecord,
} from "./namecheck";

// Real answers for the hill Savandurga; where and when is in the file.
const real = JSON.parse(
  readFileSync(resolve(__dirname, "../fixtures/name-sources-savandurga.json"), "utf8"),
) as Record<"overpass" | "wikidataSearch" | "wikipedia" | "entities", unknown>;

const NOW = new Date("2026-12-24T12:00:00Z");
const PIN = { lat: 13, lng: 77, elevationM: 1000 };
/** A point this many metres north of the pin. */
const north = (m: number) => ({ lat: 13 + m / 111_195, lng: 77 });
const rec = (over: Partial<PlaceRecord> & { m?: number }): PlaceRecord => {
  const { m = 50, ...rest } = over;
  return {
    origin: "OpenStreetMap",
    url: `https://www.openstreetmap.org/node/${m}`,
    names: ["Bilikal Betta"],
    ...north(m),
    kind: "summit",
    changedOn: "2020-01-01T00:00:00Z",
    ...rest,
  };
};
const assess = (records: PlaceRecord[], neighbours: { lat: number; lng: number }[] = []) =>
  assessName("Bilikal Betta", PIN, records, NOW, neighbours);

describe("assessName (spec 47 §C)", () => {
  it("corroborates a settled record of the name on the summit, with its source and date", () => {
    expect(assess([rec({ names: ["Bilikallu Betta"] })])).toEqual({
      status: "corroborated",
      evidence: [
        {
          source: "OpenStreetMap",
          url: "https://www.openstreetmap.org/node/50",
          name: "Bilikallu Betta",
          distanceM: 50,
          checkedOn: "2026-12-24",
        },
      ],
    });
  });

  it("takes a fort but never a village or a lake", () => {
    expect(assess([rec({ kind: "fort" })]).status).toBe("corroborated");
    expect(assess([rec({ kind: "other" })])).toEqual({
      status: "not_found",
      nearMisses: [
        {
          url: "https://www.openstreetmap.org/node/50",
          source: "OpenStreetMap",
          why: "it is not a hill or a fort",
        },
      ],
    });
  });

  it.each([
    [{ m: 450 }, [], /0\.5 km away/],
    [{ m: 300 }, [], /300 m away and gives no height/],
    [{ elevationM: 1101 }, [], /height is 1101 m/],
    [{ lat: undefined }, [], /no position/],
    [{ m: 150 }, [north(200)], /nearer to another summit/],
  ])("does not count a record that may be another hill: %j", (over, neighbours, why) => {
    const v = assess([rec(over)], neighbours);
    expect(v.status).toBe("not_found");
    expect(v).toMatchObject({ nearMisses: [{ why: expect.stringMatching(why) as string }] });
  });

  it("counts a record farther out when its height agrees", () => {
    expect(assess([rec({ m: 300, elevationM: 1090 })]).status).toBe("corroborated");
  });

  it("allows heights to differ more on a high mountain", () => {
    const high = { ...PIN, elevationM: 6000 };
    const v = (e: number) => assessName("Bilikal", high, [rec({ elevationM: e })], NOW).status;
    expect(v(5840)).toBe("corroborated");
    expect(v(5800)).toBe("not_found");
  });

  it("shows both names when a source calls the same summit something else", () => {
    const other = rec({ m: 90, names: ["Kari Gudda"], origin: "GeoNames", url: "g" });
    expect(assess([rec({}), other])).toEqual({
      status: "contradicted",
      others: [{ source: "GeoNames", url: "g", name: "Kari Gudda", distanceM: 90 }],
      matches: [
        {
          source: "OpenStreetMap",
          url: "https://www.openstreetmap.org/node/50",
          name: "Bilikal Betta",
          distanceM: 50,
        },
      ],
    });
    expect(assess([other])).toMatchObject({ status: "contradicted", matches: [] });
  });

  it("is not disputed by a neighbouring knob, a fort, or a record that says nothing", () => {
    expect(assess([rec({}), rec({ m: 120, names: ["Kari Gudda"] })]).status).toBe("corroborated");
    expect(assess([rec({ m: 60, names: ["Kari Gudda"], kind: "fort" }), rec({})]).status).toBe(
      "corroborated",
    );
    expect(assess([rec({ m: 60, names: ["Peak 1000"] }), rec({})]).status).toBe("corroborated");
    expect(assess([rec({ m: 250, names: ["Kari Gudda"], elevationM: 1000 })]).status).toBe(
      "not_found",
    );
  });

  it("does not dispute a record by another of its own names", () => {
    expect(assess([rec({ names: ["Kari Gudda", "Bilikal"] })]).status).toBe("corroborated");
  });

  it("makes an entry anyone can edit wait until it has stood 30 days", () => {
    expect(assess([rec({ changedOn: "2026-11-24T12:00:00Z" })]).status).toBe("corroborated");
    expect(assess([rec({ changedOn: "2026-11-24T12:00:01Z" })]).status).toBe("too_new");
    expect(assess([rec({ changedOn: undefined })]).status).toBe("too_new");
    expect(assess([rec({ changedOn: undefined, origin: "GeoNames" })]).status).toBe("corroborated");
  });
});

describe("linkedIds", () => {
  it("keeps only the ids of records on allow-listed sites", () => {
    expect(
      linkedIds(
        "see https://www.openstreetmap.org/node/682012201#map=1 and (https://openstreetmap.org/way/12) " +
          "https://www.wikidata.org/wiki/Q2723663 https://en.wikipedia.org/wiki/Savandurga_%28hill%29?x=1 " +
          "https://kn.m.wikipedia.org/wiki/%E0%B2%B8%E0%B2%BE",
      ),
    ).toEqual({
      osm: [
        { type: "node", id: "682012201" },
        { type: "way", id: "12" },
      ],
      items: ["Q2723663"],
      articles: [
        { lang: "en", title: "Savandurga (hill)" },
        { lang: "kn", title: "ಸಾ" },
      ],
    });
  });

  it("ignores every other address, including look-alikes and injections", () => {
    expect(
      linkedIds(
        "https://evil.example/node/1 https://openstreetmap.org.evil.example/node/1 " +
          "https://evil.example/?u=wikidata.org/wiki/Q1 http://169.254.169.254/ " +
          "https://en.wikipedia.org/wiki/A%7CB https://en.wikipedia.org/wiki/%ZZ " +
          "https://www.openstreetmap.org/node/1);out;",
      ),
    ).toEqual({ ...NO_LINKS, osm: [{ type: "node", id: "1" }] });
  });

  it("follows at most three links of a kind", () => {
    const many = Array.from({ length: 9 }, (_, i) => `https://www.wikidata.org/wiki/Q${i + 1}`);
    expect(linkedIds(many.join(" ")).items).toEqual(["Q1", "Q2", "Q3"]);
  });
});

describe("parsers, on captured answers", () => {
  it("reads OpenStreetMap names, kinds, heights and dates", () => {
    const records = parseOsm(real.overpass);
    const top = records.find((r) => r.url.endsWith("/node/10763170459"))!;
    expect(top).toMatchObject({
      names: ["Biligudda Peak", "Savanadurga", "Savanadurga", "ಸಾವನದುರ್ಗ"],
      elevationM: 1228,
      kind: "summit",
      changedOn: "2025-12-12T16:23:55Z",
    });
    const wood = records.find((r) => r.url.endsWith("/relation/5554339"))!;
    expect(wood).toMatchObject({ kind: "other", lat: 12.8984961 });
  });

  it("knows a fort, also a ruined one, and skips a height it can't read", () => {
    const of = (tags: Record<string, string>) =>
      parseOsm({ elements: [{ type: "way", id: 1, tags }] })[0];
    expect(of({ historic: "fort" }).kind).toBe("fort");
    expect(of({ historic: "ruins", ruins: "castle" }).kind).toBe("fort");
    expect(of({ historic: "ruins" }).kind).toBe("other");
    expect(of({ natural: "peak", ele: "3000 ft" }).elevationM).toBeUndefined();
    expect(of({ "name:etymology": "Rama", "name:kn-Latn": "Betta" }).names).toEqual(["Betta"]);
    expect(parseOsm({ elements: [{ type: "way", id: 1 }] })[0].names).toEqual([]);
  });

  it("reads a Wikidata item with its Wikipedia titles as one record", () => {
    expect(parseItemIds(real.wikidataSearch)).toEqual(["Q2723663", "Q7510385"]);
    const articles = parseArticles(real.wikipedia);
    expect(articles).toEqual([
      { item: "Q2723663", lat: 12.9195, lng: 77.2921, changedOn: "2026-10-07T06:07:37Z" },
    ]);
    const hill = parseEntities(real.entities, articles).find((r) => r.url.endsWith("Q2723663"))!;
    expect(hill).toMatchObject({
      origin: "Wikidata",
      kind: "summit",
      lat: 12.919654,
      changedOn: "2026-04-08T22:55:36Z",
    });
    expect(hill.names).toEqual(expect.arrayContaining(["Savandurga", "Sewandroog", "ಸಾವನದುರ್ಗ"]));
  });

  const entity = (over: object) =>
    parseEntities({ entities: { Q1: { id: "Q1", modified: "2020-01-01T00:00:00Z", ...over } } }, [
      { item: "Q1", lat: 1, lng: 2, changedOn: "2026-12-01T00:00:00Z" },
    ])[0];
  const claim = (value: unknown, rank = "normal") => ({ rank, mainsnak: { datavalue: { value } } });

  it("takes an article's position, and its date, only when the item has none", () => {
    expect(entity({})).toMatchObject({ lat: 1, lng: 2, changedOn: "2026-12-01T00:00:00Z" });
  });

  it("reads heights in metres or feet, forts, and skips withdrawn claims", () => {
    const ele = (amount: string, unit: string, rank?: string) =>
      entity({ claims: { P2044: [claim({ amount, unit: `http://x/entity/${unit}` }, rank)] } })
        .elevationM;
    expect(ele("+1226", "Q11573")).toBe(1226);
    expect(ele("+1000", "Q3710")).toBe(305);
    expect(ele("+1000", "Q828224")).toBeUndefined();
    expect(ele("+1226", "Q11573", "deprecated")).toBeUndefined();
    expect(entity({ claims: { P31: [claim({ id: "Q1785071" })] } }).kind).toBe("fort");
    expect(entity({ claims: { P31: [claim({ id: "Q532" })] } }).kind).toBe("other");
  });

  it("drops an item that does not exist", () => {
    expect(parseEntities({ entities: { "-1": { missing: "" } } }, [])).toEqual([]);
  });

  it("throws on an error or part of an answer, never reads it as nothing there", () => {
    expect(() => parseOsm({ remark: "runtime error" })).toThrow();
    expect(() => parseItemIds({ error: { code: "maxlag" } })).toThrow(/maxlag/);
    expect(() => parseItemIds({ query: {} })).toThrow();
    expect(() => parseItemIds(null)).toThrow();
    expect(() => parseArticles({})).toThrow();
    expect(() => parseArticles({ batchcomplete: true, continue: {} })).toThrow(/part/);
    expect(() => parseEntities({}, [])).toThrow();
    // "Nothing near" is a real answer (captured at 20.5,71.0, open sea).
    expect(parseArticles({ batchcomplete: true })).toEqual([]);
  });
});

describe("askAgainWhileBusy", () => {
  const busy = { error: { code: "cirrussearch-too-busy-error" } }; // seen live, 2026-12-24

  it("asks again when the source says it is busy, but not for ever", async () => {
    const get = vi.fn().mockResolvedValueOnce(busy).mockResolvedValue({ query: {} });
    expect(await askAgainWhileBusy(get, 0)).toEqual({ query: {} });
    expect(get).toHaveBeenCalledTimes(2);

    const never = vi.fn().mockResolvedValue(busy);
    expect(await askAgainWhileBusy(never, 0)).toEqual(busy);
    expect(never).toHaveBeenCalledTimes(3);
  });

  it("takes any other answer, an error too, the first time", async () => {
    const get = vi.fn().mockResolvedValue({ error: { code: "no-such-entity" } });
    await askAgainWhileBusy(get, 0);
    expect(get).toHaveBeenCalledTimes(1);
  });
});

describe("checkName", () => {
  const SAVANDURGA = { lat: 12.9197, lng: 77.293, elevationM: 1200 };
  const geoname = { id: "1", name: "Elsewhere", lat: 30, lng: 80 };
  const io = (over: Partial<NameCheckIO> = {}): NameCheckIO => ({
    overpass: () => Promise.resolve(real.overpass),
    fetchJson: (url) =>
      Promise.resolve(
        url.includes("list=geosearch")
          ? real.wikidataSearch
          : url.includes("wikipedia.org")
            ? real.wikipedia
            : real.entities,
      ),
    geonames: () => [geoname],
    ...over,
  });
  const down = () => Promise.reject(new Error("HTTP 504"));

  it("corroborates a real hill from both open sources", async () => {
    const v = await checkName("Savandurga", SAVANDURGA, { io: io(), now: NOW });
    expect(v).toMatchObject({
      status: "corroborated",
      evidence: [{ source: "OpenStreetMap" }, { source: "Wikidata" }],
    });
  });

  it("refuses the names of the hill's neighbouring knobs and of nothing at all", async () => {
    for (const name of ["Karigudda", "Nonesuch Betta"]) {
      const v = await checkName(name, SAVANDURGA, { io: io(), now: NOW });
      expect(v.status, name).toBe("contradicted");
    }
  });

  it.each([
    ["OpenStreetMap", { overpass: down }],
    ["Wikidata and Wikipedia", { fetchJson: down }],
    ["GeoNames", { geonames: () => [] }],
  ])("could not check while %s is silent, whatever the others say", async (who, over) => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const found = await checkName("Savandurga", SAVANDURGA, { io: io(over), now: NOW });
    expect(found).toEqual({ status: "could_not_check", unreachable: [who] });
    const empty = { lat: 20.5, lng: 71 };
    const missing = await checkName("Savandurga", empty, { io: io(over), now: NOW });
    expect(missing.status).toBe("could_not_check");
    vi.restoreAllMocks();
  });

  it("reads the GeoNames snapshot near the pin", async () => {
    const near = { id: "gn-77", name: "Bilikal Betta", ...north(10), elevationM: 1010 };
    const v = await checkName("Bilikal Betta", PIN, {
      io: io({ geonames: () => [near, geoname] }),
      now: NOW,
    });
    expect(v).toMatchObject({
      status: "corroborated",
      evidence: [{ source: "GeoNames", url: "https://www.geonames.org/77" }],
    });
  });

  it("looks linked records up by id, and holds them to the same test", async () => {
    const urls: string[] = [];
    let query = "";
    const v = await checkName("Savandurga", PIN, {
      now: NOW,
      links: linkedIds(
        "https://www.openstreetmap.org/node/5 https://www.wikidata.org/wiki/Q2723663 " +
          "https://www.wikidata.org/wiki/Q999999999 https://zz.wikipedia.org/wiki/Foo",
      ),
      io: io({
        overpass: (q) => ((query = q), Promise.resolve({ elements: [] })),
        fetchJson: (url) => {
          urls.push(url);
          if (url.includes("list=geosearch")) return Promise.resolve({ query: { geosearch: [] } });
          if (url.includes("wikipedia.org")) return Promise.resolve({ batchcomplete: true });
          if (url.includes("Q999999999"))
            return Promise.resolve({ error: { code: "no-such-entity" } });
          if (url.includes("zzwiki")) return Promise.resolve({ error: { code: "param-missing" } });
          return Promise.resolve(real.entities);
        },
      }),
    });
    expect(query).toContain("node(5);");
    expect(v).toMatchObject({
      status: "not_found",
      nearMisses: expect.arrayContaining([
        {
          source: "Wikidata",
          url: "https://www.wikidata.org/wiki/Q2723663",
          why: expect.stringMatching(/km away/) as string,
        },
      ]) as unknown,
    });
    expect(new Set(urls.map((u) => new URL(u).hostname))).toEqual(
      new Set(["www.wikidata.org", "en.wikipedia.org"]),
    );
  });

  it("asks for enough to judge: names, kinds, positions and edit dates", () => {
    expect(overpassQuery(PIN, NO_LINKS)).toBe(
      "[out:json][timeout:50];(nwr(around:1000,13,77)[name][natural];" +
        "nwr(around:1000,13,77)[name][historic];nwr(around:1000,13,77)[name][place];);out center meta;",
    );
  });
});
