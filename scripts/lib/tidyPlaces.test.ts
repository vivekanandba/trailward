import { describe, it, expect } from "vitest";
import type { Trek } from "../../src/lib/trek";
import { outsideIndia, sameNamePairs, tidyPlaces, type NamedSummit } from "./tidyPlaces";

const north = (metres: number): number => 18.5 + metres / 111_195;
const pin = (id: string, name: string, metres = 0, extra: Partial<Trek> = {}): Trek => ({
  id,
  name,
  lat: north(metres),
  lng: 73.8,
  tier: "discovery",
  sources: [`https://example.org/${id}`],
  verified: false,
  ...extra,
});
const summit = (id: string, name: string, metres: number): NamedSummit => ({
  id,
  name,
  lat: north(metres),
  lng: 73.8,
});
const tidy = (treks: Trek[], opts: Partial<Parameters<typeof tidyPlaces>[1]> = {}) =>
  tidyPlaces(treks, {
    summits: [],
    notHills: [],
    known: new Set(),
    hasPage: new Set(),
    ...opts,
  });
const ids = (r: { treks: Trek[] }): string[] => r.treks.map((t) => t.id);

describe("tidyPlaces: an unnamed pin takes the name another source has (spec 31)", () => {
  it("names the pin, cites the source and keeps everything else of the pin's", () => {
    const pins = [pin("osm-1", "Unnamed Peak", 0, { elevationM: 900 })];
    const { treks, report } = tidy(pins, {
      summits: [{ ...summit("7", "Takmak", 200), altNames: ["Takmak Fort"], elevationM: 850 }],
    });
    expect(treks).toEqual([
      {
        ...pins[0],
        name: "Takmak",
        altNames: ["Takmak Fort"],
        sources: ["https://example.org/osm-1", "https://www.geonames.org/7"],
      },
    ]);
    expect(report.named).toEqual([{ id: "osm-1", name: "Takmak", from: "gn-7" }]);
  });

  it("leaves it unnamed when the name is over 250 m off or already on the map", () => {
    const u = pin("osm-1", "Unnamed Peak");
    expect(tidy([u], { summits: [summit("7", "Takmak", 260)] }).treks).toEqual([u]);
    const placed = [u, pin("osm-2", "Takmak Fort", 300)];
    expect(tidy(placed, { summits: [summit("7", "Takmak", 200)] }).treks).toEqual(placed);
  });

  it("gives one name to one pin: the nearest", () => {
    const { treks } = tidy([pin("osm-1", "Unnamed Peak"), pin("osm-2", "Unnamed Peak", 150)], {
      summits: [summit("7", "Takmak", 120)],
    });
    expect(treks.map((t) => t.name)).toEqual(["Unnamed Peak", "Takmak"]);
  });

  it("takes the nearer of two names, and never renames a detected or curated record", () => {
    const summits = [summit("7", "Far", 200), summit("8", "Near", 50)];
    const [t] = tidy([pin("osm-1", "Unnamed Peak")], { summits }).treks;
    expect(t.name).toBe("Near");
    for (const extra of [{ detected: true }, { tier: "curated" as const }]) {
      const u = pin("d12-1", "Unnamed peak (~900 m)", 0, extra);
      expect(tidy([u], { summits }).treks).toEqual([u]);
    }
  });
});

describe("tidyPlaces: one hill under one name is one record (spec 31)", () => {
  it("merges within 300 m into the richer record, which gains what it lacked", () => {
    const poor = pin("gn-1", "Amba Dongar", 0, { nearestTown: "Kawant", elevationM: 500 });
    const rich = pin("wd-Q1", "Ambā Dongar", 290, {
      landCover: "Forest",
      bestSeason: "Oct–Feb",
    });
    const { treks, report } = tidy([poor, rich]);
    expect(treks).toHaveLength(1);
    expect(treks[0]).toMatchObject({
      id: "wd-Q1",
      name: "Ambā Dongar",
      altNames: ["Amba Dongar"],
      nearestTown: "Kawant",
      sources: ["https://example.org/wd-Q1", "https://example.org/gn-1"],
    });
    expect(treks[0].elevationM).toBeUndefined(); // two sources' heights are not mixed
    expect(report.merged).toEqual([
      { kept: "wd-Q1", dropped: "gn-1", name: "Ambā Dongar", metres: 290 },
    ]);
  });

  it("keeps last week's record, then the one with a page, over a richer newcomer", () => {
    const a = pin("gn-1", "Kota");
    const b = pin("osmx-1", "Kota", 100, { landCover: "Bare / sparse" });
    expect(ids(tidy([a, b]))).toEqual(["osmx-1"]);
    expect(ids(tidy([a, b], { hasPage: new Set(["gn-1"]) }))).toEqual(["gn-1"]);
    expect(ids(tidy([a, b], { hasPage: new Set(["osmx-1"]), known: new Set(["gn-1"]) }))).toEqual([
      "gn-1",
    ]);
  });

  it("leaves pairs beyond 300 m, other names, detected and curated records alone", () => {
    const apart = [pin("gn-1", "Kota"), pin("wd-Q1", "Kota", 310)];
    expect(tidy(apart).treks).toEqual(apart);
    expect(sameNamePairs(apart, 1)).toHaveLength(1); // listed, not merged
    const others = [
      pin("gn-1", "Kota"),
      pin("gn-2", "Kot", 10),
      pin("d12-1", "Kota", 20, { detected: true }),
      pin("kota", "Kota", 30, { tier: "curated" }),
      pin("osm-1", "Unnamed Peak", 40),
      pin("osm-2", "Unnamed Peak", 50),
    ];
    expect(tidy(others).treks).toEqual(others);
  });

  it("changes nothing on a second run", () => {
    const summits = [summit("7", "Takmak", 200)];
    const once = tidy(
      [pin("osm-1", "Unnamed Peak"), pin("gn-1", "Kota", 900), pin("wd-Q1", "Kota", 1000)],
      {
        summits,
      },
    );
    const twice = tidy(once.treks, { summits });
    expect(twice.treks).toEqual(once.treks);
    expect(twice.report).toEqual({ named: [], merged: [], dropped: [], credits: [] });
  });
});

describe("tidyPlaces: a photo credit loses an email address (spec 31)", () => {
  it("keeps the photo, the author and the licence, and reports only the id", () => {
    const photo = (n: number, who: string) => ({ url: `https://e.org/${n}`, attribution: who });
    const dirty = photo(1, "Asha Rao (asha@example.org), CC0");
    const other = photo(2, "Ravi, CC0");
    const p = pin("osm-1", "Kota", 0, { image: dirty, gallery: [dirty, other] });
    const { treks, report } = tidy([p, pin("osm-2", "Betta", 900, { image: other })]);
    const clean = photo(1, "Asha Rao, CC0");
    expect(treks[0]).toEqual({ ...p, image: clean, gallery: [clean, other] });
    expect(report.credits).toEqual(["osm-1"]);
  });
});

describe("tidyPlaces: what is not a hill in India goes (spec 31)", () => {
  it("drops a listed record with its reason, until its name changes", () => {
    const notHills = [{ id: "osm-9", name: "speed braker", reason: "a road hump" }];
    const { treks, report } = tidy([pin("osm-9", "speed braker"), pin("osm-1", "Kota", 900)], {
      notHills,
    });
    expect(ids({ treks })).toEqual(["osm-1"]);
    expect(report.dropped).toEqual([{ id: "osm-9", name: "speed braker", reason: "a road hump" }]);
    expect(ids(tidy([pin("osm-9", "Kota Betta")], { notHills }))).toEqual(["osm-9"]);
    // An entry without a name (a private person's) matches on the id alone.
    const nameless = [{ id: "osm-9", reason: "a private house" }];
    const unsaid = tidy([pin("osm-9", "Whoever")], { notHills: nameless });
    expect(unsaid.treks).toEqual([]);
    expect(unsaid.report.dropped[0].name).toBe("(name withheld)"); // CI logs are public
  });

  it("never lends a dropped record's name to an unnamed pin", () => {
    const notHills = [{ id: "gn-7", name: "play park", reason: "a playground" }];
    const { treks } = tidy([pin("osm-1", "Unnamed Peak")], {
      notHills,
      summits: [summit("7", "play park", 10)],
    });
    expect(treks[0].name).toBe("Unnamed Peak");
  });

  it("drops what lies in Nepal or Bangladesh, never a curated record", () => {
    const at = { lat: 28.246, lng: 83.949 };
    const treks = [pin("d12-1", "Adhikari", 0, { ...at, detected: true })];
    expect(tidy(treks).report.dropped[0].reason).toBe("outside India");
    const curated = [pin("x", "X", 0, { ...at, tier: "curated" })];
    expect(tidy(curated).treks).toEqual(curated);
  });

  it("calls no place in India outside it, right up to the borders", () => {
    const india: [string, number, number][] = [
      ["Kangchenjunga", 27.7025, 88.1475],
      ["Sandakphu", 27.1059, 88.0017],
      ["Nanda Devi", 30.3763, 79.9709],
      ["Om Parvat", 30.2, 81.0],
      ["Phawngpui", 22.6317, 93.0386],
      ["Saramati", 25.7444, 95.0333],
      ["Sundarbans", 21.7, 88.9],
      ["Saddle Peak, Andaman", 13.1653, 93.0053],
      ["Gorakhpur", 26.76, 83.37],
    ];
    for (const [name, lat, lng] of india)
      expect([name, outsideIndia({ lat, lng })]).toEqual([name, false]);
  });
});
