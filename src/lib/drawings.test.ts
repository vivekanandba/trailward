import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import { climateCellKey, type MonthlyRain } from "./climate";
import {
  HILL_BOX,
  HILL_MIN_CONFIDENCE,
  HILL_VERTICAL_EXAGGERATION,
  dayDrawing,
  hillDrawing,
  yearDrawing,
  type HillInput,
} from "./drawings";
import { sunTimes, type SunTimes } from "./sun";

// Spec 45 R1–R4. Each drawing is arithmetic on fields a record holds, and its
// text says what the picture shows (spec 44 D1, D4).
const BAD = /undefined|NaN|Infinity|null|\s,|,\s*[.;]|\band\s*[.;]|\s{2,}|^\s|\s$|\(\s*\)/;

// The numbers in an SVG path, in order.
const numbers = (path: string): number[] => (path.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

// Skandagiri's climate cell and its record, as committed on 2026-12-05.
const SKANDAGIRI_RAIN = [
  6.4, 6.4, 5.9, 26.9, 114.3, 105.9, 194.6, 127.3, 137.8, 139.6, 185.9, 32.7,
];
// Below the snow line, in the south, with no season anybody entered.
const LOW = { tier: "curated", elevationM: 1450, lat: 13.4 } as const;
// Above it, in the north: snow decides the season there (spec 46).
const HIGH = { tier: "curated", elevationM: 3700, lat: 30.5 } as const;
const SKANDAGIRI = { reliefM: 318, meanSlopeDeg: 13.4, terrainConfidence: 1 };

describe("hillDrawing", () => {
  it("draws relief as height and mean slope as the flank, at the finest scale that fits", () => {
    const d = hillDrawing(SKANDAGIRI);
    if (d?.kind !== "drawn") throw new Error("expected a drawing");
    expect(d.metresPerUnit).toBe(10);
    expect(d.dashed).toBe(false);
    // 318 m doubled at 10 m a unit is 63.6 units up from the baseline at 100;
    // 318 / tan(13.4°) = 1334.8 m is 133.5 units either side of the middle.
    expect(d.path).toBe(
      "M26.5,100 C99.9,100 106.6,36.4 160,36.4 C213.4,36.4 220.1,100 293.5,100 Z",
    );
    expect(d.gridStepM).toBe(100);
    expect(d.gridYs).toEqual([80, 60, 40]);
    expect(d.text).toBe(
      "By the elevation model, the ground within 450 m of this point has 318 m of relief " +
        "and a mean slope of 13.4°. The outline is made from those two numbers and is not this " +
        "hill's real height, width or profile; heights are drawn at twice their scale. " +
        "The drawing is 3.2 km across. " +
        "Lines mark every 100 m.",
    );
  });

  it("keeps one scale across hills, so a low one looks low", () => {
    const low = hillDrawing({ reliefM: 62, meanSlopeDeg: 6.1, terrainConfidence: 0.53 });
    if (low?.kind !== "drawn") throw new Error("expected a drawing");
    expect(low.metresPerUnit).toBe(10);
    const top = Math.min(...numbers(low.path).filter((_, i) => i % 2 === 1));
    expect(HILL_BOX.h - top).toBeCloseTo((62 * HILL_VERTICAL_EXAGGERATION) / 10, 1);
    // Lower than 100 m, so its lines are closer: the scale must still show.
    expect(low.gridStepM).toBe(50);
    expect(low.gridYs).toEqual([90]);
    expect(low.text).toMatch(/The drawing is 3\.2 km across\. Lines mark every 50 m\./);
    const coarse = hillDrawing({ reliefM: 90, meanSlopeDeg: 2.5, terrainConfidence: 0.875 });
    if (coarse?.kind !== "drawn") throw new Error("expected a drawing");
    expect(coarse.metresPerUnit).toBe(20);
    expect(coarse.gridYs).toEqual([95]);
    expect(coarse.text).toMatch(/The drawing is 6\.4 km across\./);
  });

  it("dashes the outline below full confidence and says why", () => {
    const d = hillDrawing({ reliefM: 62, meanSlopeDeg: 6.1, terrainConfidence: 0.53 });
    if (d?.kind !== "drawn") throw new Error("expected a drawing");
    expect(d.dashed).toBe(true);
    expect(d.text).toMatch(
      /Dashed: this relief is less certain, because about 20 m of it could be noise in the elevation model\.$/,
    );
    const full = hillDrawing({ reliefM: 100, meanSlopeDeg: 6.1, terrainConfidence: 1 });
    expect(full?.kind === "drawn" && full.dashed).toBe(false);
    // 100 m is one whole 100 m step, so it needs no closer lines.
    expect(full?.kind === "drawn" && [full.gridStepM, full.gridYs]).toEqual([100, [80]]);
    expect(full?.text).not.toMatch(/Dashed/);
  });

  it("leaves the drawing out below the confidence floor, with a sentence", () => {
    const d = hillDrawing({ reliefM: 40, meanSlopeDeg: 1.1, terrainConfidence: 0.25 });
    expect(d).toEqual({
      kind: "omitted",
      text: "Not drawn: the elevation model finds only 40 m of relief around this point, too little to draw a shape from.",
    });
    const atFloor = hillDrawing({
      reliefM: 60,
      meanSlopeDeg: 6,
      terrainConfidence: HILL_MIN_CONFIDENCE,
    });
    expect(atFloor?.kind).toBe("drawn");
  });

  it("steps to a coarser stated scale for a hill too big for the box", () => {
    // The tallest and the broadest shapes in the dataset on 2026-12-05.
    const tall = hillDrawing({ reliefM: 1663, meanSlopeDeg: 60, terrainConfidence: 1 });
    if (tall?.kind !== "drawn") throw new Error("expected a drawing");
    expect(tall.metresPerUnit).toBe(40);
    expect(tall.gridStepM).toBe(500);
    expect(tall.gridYs).toEqual([75, 50, 25]);
    expect(tall.text).toMatch(/Lines mark every 500 m\./);
    const broad = hillDrawing({ reliefM: 200, meanSlopeDeg: 4.4, terrainConfidence: 1 });
    if (broad?.kind !== "drawn") throw new Error("expected a drawing");
    expect(broad.metresPerUnit).toBe(20);
  });

  it("keeps its lines on a low hill that is only wide, so the coarse scale still shows", () => {
    // 400 m at 3° needs 80 m a unit for its width; lines every 500 m would be none.
    const wide = hillDrawing({ reliefM: 400, meanSlopeDeg: 3, terrainConfidence: 1 });
    if (wide?.kind !== "drawn") throw new Error("expected a drawing");
    expect(wide.metresPerUnit).toBe(80);
    expect(wide.gridStepM).toBe(100);
    expect(wide.gridYs).toHaveLength(4);
  });

  it("does not report a missing reading as flat ground", () => {
    // `computeTerrain` stores 0 m at confidence 0 for both (spec 11).
    expect(hillDrawing({ reliefM: 0, meanSlopeDeg: 0, terrainConfidence: 0 })).toEqual({
      kind: "omitted",
      text: "Not drawn: the elevation model shows no relief around this point, or had no reading here.",
    });
  });

  it("stays inside its box at every scale", () => {
    for (const reliefM of [60, 153, 318, 517, 742, 1663, 3000]) {
      for (const meanSlopeDeg of [1.4, 4.1, 12.7, 22.8, 35, 47.2, 60]) {
        const d = hillDrawing({ reliefM, meanSlopeDeg, terrainConfidence: 1 });
        if (d?.kind !== "drawn") continue;
        const n = numbers(d.path);
        const xs = n.filter((_, i) => i % 2 === 0);
        const ys = n.filter((_, i) => i % 2 === 1);
        expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
        expect(Math.max(...xs)).toBeLessThanOrEqual(HILL_BOX.w);
        expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
        expect(Math.max(...ys)).toBe(HILL_BOX.h);
        for (const y of d.gridYs) expect(y).toBeGreaterThanOrEqual(Math.min(...ys));
      }
    }
  });

  it("does not draw a top on a point with no lower ground around it", () => {
    // osm-8157554069 (Marmala): 307 m of relief, all of it above the point.
    const low = { reliefM: 307, meanSlopeDeg: 19.6, terrainConfidence: 1 };
    expect(hillDrawing({ ...low, prominenceProxyM: 0 })).toEqual({
      kind: "omitted",
      text: "Not drawn: the elevation model shows no lower ground 450 m around this point, so it cannot be drawn as a top.",
    });
    expect(hillDrawing({ ...low, prominenceProxyM: 1 })?.kind).toBe("drawn");
    expect(hillDrawing(low)?.kind).toBe("drawn");
  });

  it("says so, and draws nothing, when a shape cannot be made from the numbers", () => {
    expect(hillDrawing({ reliefM: 80, meanSlopeDeg: 0, terrainConfidence: 0.75 })).toEqual({
      kind: "omitted",
      text: "Not drawn: the measured mean slope here is 0°, which gives no shape to draw.",
    });
    expect(hillDrawing({ reliefM: 9000, meanSlopeDeg: 60, terrainConfidence: 1 })).toEqual({
      kind: "omitted",
      text: "Not drawn: 9000 m of relief at a mean slope of 60° is too tall or too wide for this drawing's scales.",
    });
  });

  it("returns nothing at all for a record without the fields (D1: omitted, not filled)", () => {
    expect(hillDrawing({})).toBeUndefined();
    expect(hillDrawing({ reliefM: 318, meanSlopeDeg: 13.4 })).toBeUndefined();
    expect(hillDrawing({ reliefM: 318, terrainConfidence: 1 })).toBeUndefined();
    expect(hillDrawing({ meanSlopeDeg: 13.4, terrainConfidence: 1 })).toBeUndefined();
    expect(hillDrawing({ reliefM: NaN, meanSlopeDeg: 13.4, terrainConfidence: 1 })).toBeUndefined();
    expect(hillDrawing({ reliefM: -5, meanSlopeDeg: 13.4, terrainConfidence: 1 })).toBeUndefined();
    expect(hillDrawing({ reliefM: 318, meanSlopeDeg: 90, terrainConfidence: 1 })).toBeUndefined();
    expect(hillDrawing({ reliefM: 318, meanSlopeDeg: -1, terrainConfidence: 1 })).toBeUndefined();
    expect(
      hillDrawing({ reliefM: 318, meanSlopeDeg: 13.4, terrainConfidence: -0.1 }),
    ).toBeUndefined();
    // Confident and flat at once is a contradiction, not a hill to describe.
    expect(hillDrawing({ reliefM: 0, meanSlopeDeg: 5, terrainConfidence: 0.8 })).toBeUndefined();
    expect(hillDrawing({ reliefM: 318, meanSlopeDeg: 13.4, terrainConfidence: 2 })).toBeUndefined();
  });
});

describe("yearDrawing", () => {
  it("shades each month by its share of the wettest, one hue", () => {
    const y = yearDrawing(SKANDAGIRI_RAIN, LOW);
    if (!y) throw new Error("expected a drawing");
    expect(y.cells.map((c) => c.month)).toEqual([
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ]);
    expect(y.cells[6]).toEqual({ month: "Jul", mm: 195, opacity: 1 });
    expect(y.cells[2].opacity).toBeCloseTo(0.1 + (0.9 * 5.9) / 194.6, 2);
    expect(y.now).toBeUndefined();
    expect(y.guide).toEqual([]);
  });

  it("brackets the drier stretch from rainfall, split where it wraps the new year", () => {
    const y = yearDrawing(SKANDAGIRI_RAIN, LOW);
    expect(y?.drier).toEqual([
      { from: 0, to: 3 },
      { from: 11, to: 11 },
    ]);
    expect(y?.text).toBe(
      "Mean rain by month, Jan to Dec, in mm: 6, 6, 6, 27, 114, 106, 195, 127, 138, 140, 186, 33. " +
        "Each month is shaded against the wettest here, 195 mm. " +
        "Drier stretch by rainfall: Dec–Apr.",
    );
  });

  it("brackets a guide season separately and states where the two disagree", () => {
    const y = yearDrawing(SKANDAGIRI_RAIN, { ...LOW, bestSeason: "Oct–Feb" }, 10);
    if (!y) throw new Error("expected a drawing");
    expect(y.guide).toEqual([
      { from: 0, to: 1 },
      { from: 9, to: 11 },
    ]);
    expect(y.now).toBe(10);
    expect(y.text).toBe(
      "Mean rain by month, Jan to Dec, in mm: 6, 6, 6, 27, 114, 106, 195, 127, 138, 140, 186, 33. " +
        "Each month is shaded against the wettest here, 195 mm. " +
        "Drier stretch by rainfall: Dec–Apr. Guide season: Oct–Feb. " +
        "Oct and Nov are in the guide season but not among the drier months. " +
        "Mar and Apr are among the drier months but outside the guide season. " +
        "This month, Nov, averages 186 mm.",
    );
  });

  it("says nothing of disagreement when the two agree", () => {
    const y = yearDrawing(SKANDAGIRI_RAIN, { ...LOW, bestSeason: "Dec–Apr" });
    expect(y?.text).toBe(
      "Mean rain by month, Jan to Dec, in mm: 6, 6, 6, 27, 114, 106, 195, 127, 138, 140, 186, 33. " +
        "Each month is shaded against the wettest here, 195 mm. " +
        "Drier stretch by rainfall: Dec–Apr. Guide season: Dec–Apr.",
    );
  });

  it("takes only a hand-entered season as a guide season", () => {
    // A discovery record's season is derived from this same rainfall
    // (`bestSeasonFrom`), so bracketing it would show one fact as two.
    for (const derived of ["Dec–Apr (driest)", "Mar (driest)", "Year-round (little rain)"]) {
      const y = yearDrawing(SKANDAGIRI_RAIN, { ...LOW, bestSeason: derived });
      expect(y?.guide).toEqual([]);
      expect(y?.text).not.toMatch(/Guide season/);
    }
    for (const blank of ["", " "]) {
      const y = yearDrawing(SKANDAGIRI_RAIN, { ...LOW, bestSeason: blank });
      expect(y?.guide).toEqual([]);
      expect(y?.text).not.toMatch(/Guide season/);
    }
  });

  it("gives an entered season it cannot bracket in words", () => {
    for (const odd of ["June", "May–Jun, Sep", "Oct-Feb", "Oct–Foo", "winter", "Oct–Oct"]) {
      for (const place of [LOW, HIGH]) {
        const y = yearDrawing(SKANDAGIRI_RAIN, { ...place, bestSeason: odd });
        expect(y?.guide).toEqual([]);
        expect(y?.text).toContain(`Guide season: ${odd} (not marked on the drawing).`);
        // Its months are not known, so nothing is claimed about how they differ.
        expect(y?.text).not.toMatch(/the guide season/);
      }
    }
  });

  it("compares a guide season with eleven drier months, and takes an unknown height as high", () => {
    const rain = [0, 0, 0, 0, 0, 0, 400, 0, 0, 0, 0, 0];
    const y = yearDrawing(rain, { ...LOW, bestSeason: "Jun–Jul" });
    expect(y?.text).toMatch(/Jul is in the guide season but not among the drier months\./);
    const unknown = yearDrawing(rain, { ...HIGH, elevationM: undefined });
    expect(unknown?.drier).toEqual([]);
    expect(unknown?.text).toMatch(/not a season to go/);
  });

  it("handles a place with no dry month, and one that is dry all year", () => {
    const even = yearDrawing(Array(12).fill(120), { ...LOW, bestSeason: "Oct–Feb" });
    expect(even?.drier).toEqual([]);
    expect(even?.text).toBe(
      "Mean rain by month, Jan to Dec, in mm: 120, 120, 120, 120, 120, 120, 120, 120, 120, 120, 120, 120. " +
        "Each month is shaded against the wettest here, 120 mm. " +
        "By rainfall no month is markedly drier than the rest. Guide season: Oct–Feb.",
    );
    const arid = yearDrawing(Array(12).fill(3), LOW);
    expect(arid?.drier).toEqual([{ from: 0, to: 11 }]);
    expect(arid?.text).toMatch(/Little rain all year\.$/);
    // With every month dry there is nothing for a guide season to disagree with.
    const guided = yearDrawing(Array(12).fill(3), { ...LOW, bestSeason: "Oct–Feb" });
    expect(guided?.text).toMatch(/Little rain all year\. Guide season: Oct–Feb\.$/);
    const none = yearDrawing(Array(12).fill(0), LOW);
    expect(none?.cells.every((c) => c.opacity === 0.1)).toBe(true);
    expect(none?.text).not.toMatch(/shaded/);
    // Under half a millimetre prints as 0 mm, so it is not shaded as a wettest.
    const trace = yearDrawing([...Array(11).fill(0), 0.4], LOW);
    expect(trace?.cells.every((c) => c.opacity === 0.1)).toBe(true);
  });

  it("does not call a year with one very wet month dry all year", () => {
    const y = yearDrawing([0, 0, 0, 0, 0, 0, 400, 0, 0, 0, 0, 0], LOW);
    expect(y?.text).toMatch(/By rainfall every month but Jul is drier\.$/);
    expect(y?.text).not.toMatch(/Little rain/);
  });

  it("names a one-month stretch as one month", () => {
    const y = yearDrawing([5, ...Array(11).fill(100)], LOW);
    expect(y?.text).toMatch(/Drier stretch by rainfall: Jan\.$/);
  });

  it("calls no month drier where snow decides the season, whoever asks", () => {
    const y = yearDrawing(SKANDAGIRI_RAIN, { ...HIGH, bestSeason: "Dec–Apr (driest)" }, 0);
    expect(y?.drier).toEqual([]);
    expect(y?.guide).toEqual([]);
    expect(y?.cells).toHaveLength(12);
    expect(y?.text).toBe(
      "Mean rain by month, Jan to Dec, in mm: 6, 6, 6, 27, 114, 106, 195, 127, 138, 140, 186, 33. " +
        "Each month is shaded against the wettest here, 195 mm. " +
        "This is rainfall only, not a season to go: snow and cold may matter here, and a dry " +
        "month is not necessarily a safe one. This month, Jan, averages 6 mm.",
    );
    // A season a person entered is not withheld (spec 46), so it is shown. It
    // must not bring the rainfall stretch back with it.
    const guided = yearDrawing(SKANDAGIRI_RAIN, { ...HIGH, bestSeason: "May–Jun" });
    expect(guided?.guide).toEqual([{ from: 4, to: 5 }]);
    expect(guided?.drier).toEqual([]);
    expect(guided?.text).toMatch(/necessarily a safe one\. Guide season: May–Jun\.$/);
    expect(guided?.text).not.toMatch(/drier/i);
  });

  it("brackets and names every drier month, not only the longest stretch", () => {
    // osm-7813748862's climate cell as committed on 2026-12-24: June is the
    // driest month and stands outside the longest run.
    const cell = [152.7, 39.6, 48, 113.1, 118.6, 21.2, 86.6, 79.5, 57.1, 264.8, 372.1, 316.6];
    const y = yearDrawing(cell, LOW);
    expect(y?.drier).toEqual([
      { from: 1, to: 2 },
      { from: 5, to: 5 },
      { from: 8, to: 8 },
    ]);
    expect(y?.text).toMatch(
      /Drier months by rainfall: Feb–Mar, Jun and Sep\. The longest drier stretch is Feb–Mar\.$/,
    );
    const guided = yearDrawing(cell, { ...LOW, bestSeason: "Feb–Mar" });
    expect(guided?.text).toMatch(
      /Jun and Sep are among the drier months but outside the guide season\.$/,
    );
  });

  it("does not pick one of two equal stretches", () => {
    const y = yearDrawing([10, 100, 100, 100, 10, 10, 100, 100, 100, 100, 100, 10], LOW);
    expect(y?.drier).toEqual([
      { from: 0, to: 0 },
      { from: 4, to: 5 },
      { from: 11, to: 11 },
    ]);
    expect(y?.text).toMatch(
      /Drier months by rainfall: May–Jun and Dec–Jan\. No one stretch is the longest\.$/,
    );
  });

  it("ignores a month that is not one", () => {
    for (const month0 of [-1, 12, 1.5, NaN]) {
      const y = yearDrawing(SKANDAGIRI_RAIN, LOW, month0);
      expect(y?.now).toBeUndefined();
      expect(y?.text).not.toMatch(/This month/);
    }
  });

  it("returns nothing for rainfall it cannot read", () => {
    expect(yearDrawing(undefined, LOW)).toBeUndefined();
    expect(yearDrawing([1, 2, 3], LOW)).toBeUndefined();
    expect(yearDrawing([...SKANDAGIRI_RAIN.slice(0, 11), NaN], LOW)).toBeUndefined();
    expect(yearDrawing([...SKANDAGIRI_RAIN.slice(0, 11), -1], LOW)).toBeUndefined();
  });
});

describe("dayDrawing", () => {
  // Skandagiri on 27 Nov 2026: 06:24 to 17:49 IST.
  const SUN: SunTimes = {
    kind: "normal",
    rise: new Date("2026-11-27T00:54:20Z"),
    set: new Date("2026-11-27T12:19:40Z"),
    riseAzimuth: 111,
    setAzimuth: 249,
  };

  it("places sunrise and sunset on a 24-hour IST day", () => {
    const d = dayDrawing(SUN);
    if (!d) throw new Error("expected a drawing");
    expect(d.rise).toBeCloseTo((6 * 60 + 24) / 1440, 6);
    expect(d.set).toBeCloseTo((17 * 60 + 49) / 1440, 6);
    expect(d.leave).toBeUndefined();
    expect(d.text).toBe("Daylight from 06:24 to 17:49 IST, 11 h 25 min.");
  });

  it("marks when to leave only from a measured drive, and counts only the drive", () => {
    const d = dayDrawing(SUN, { km: 67.6, byRoad: true, driveMin: 77 });
    if (!d) throw new Error("expected a drawing");
    expect(d.leave).toBeCloseTo((5 * 60 + 7) / 1440, 6);
    expect(d.text).toBe(
      "Daylight from 06:24 to 17:49 IST, 11 h 25 min. " +
        "To finish the drive by sunrise, leave Bengaluru by 05:07: " +
        "it is 1 h 17 min by the route planner's estimate, and the walk up is not counted.",
    );
  });

  it("keeps a drive that starts at midnight, and drops one a minute longer", () => {
    const at = dayDrawing(SUN, { km: 300, byRoad: true, driveMin: 384 });
    expect(at?.leave).toBe(0);
    expect(at?.text).toMatch(/leave Bengaluru by 00:00:/);
    expect(dayDrawing(SUN, { km: 300, byRoad: true, driveMin: 385 })?.leave).toBeUndefined();
  });

  it("drops the leave-by mark rather than guess", () => {
    const plain = "Daylight from 06:24 to 17:49 IST, 11 h 25 min.";
    for (const trip of [
      { km: 67.6, byRoad: true },
      { km: 67.6, byRoad: true, driveMin: NaN },
      { km: 67.6, byRoad: true, driveMin: 0 },
      { km: 67.6, byRoad: true, driveMin: 0.4 },
      { km: 67.6, byRoad: true, driveMin: -10 },
      // A straight line is not a drive, whatever time it claims.
      { km: 176, byRoad: false, driveMin: 77 },
      // A drive longer than the night before sunrise starts the day before,
      // which a one-day bar cannot show.
      { km: 400, byRoad: true, driveMin: 400 },
    ]) {
      const d = dayDrawing(SUN, trip);
      expect(d?.leave).toBeUndefined();
      expect(d?.text).toBe(plain);
    }
  });

  it("returns nothing where the sun does not cross the horizon", () => {
    expect(dayDrawing({ kind: "always-up" })).toBeUndefined();
    expect(dayDrawing({ kind: "always-down" })).toBeUndefined();
  });

  it("returns nothing for a day that sets before it rises on the IST clock", () => {
    // Far enough west of India's meridian, sunset falls after IST midnight.
    const wrapped: SunTimes = {
      ...SUN,
      rise: new Date("2026-06-21T09:00:00Z"),
      set: new Date("2026-06-21T23:00:00Z"),
    };
    expect(dayDrawing(wrapped)).toBeUndefined();
  });

  it("returns nothing for a time that is not one", () => {
    expect(dayDrawing(sunTimes(NaN, 77.6, 2026, 11, 27))).toBeUndefined();
    expect(dayDrawing({ ...SUN, set: new Date(NaN) })).toBeUndefined();
  });

  it("is in order and in range for every latitude and month in India, and near the pole", () => {
    for (let lat = -90; lat <= 90; lat += 5) {
      for (let m = 1; m <= 12; m++) {
        const d = dayDrawing(sunTimes(lat, 78, 2026, m, 21));
        if (Math.abs(lat) <= 40) expect(d).toBeDefined();
        if (!d) continue;
        expect(d.rise).toBeGreaterThanOrEqual(0);
        expect(d.set).toBeGreaterThan(d.rise);
        expect(d.set).toBeLessThan(1);
        expect(d.text).not.toMatch(BAD);
      }
    }
  });
});

describe("sparse and odd records (D1)", () => {
  // A small seeded generator: the same 2,000 cases on every run.
  let seed = 45;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const maybe = <T>(v: T): T | undefined => (rand() < 0.25 ? undefined : v);
  const odd = (v: number): number =>
    rand() < 0.05 ? [NaN, Infinity, -1, 0][Math.floor(rand() * 4)] : v;

  it("never throws, and never prints a hole", () => {
    for (let i = 0; i < 2000; i++) {
      const hill = hillDrawing({
        reliefM: maybe(odd(Math.round(rand() * 2000))),
        meanSlopeDeg: maybe(odd(Math.round(rand() * 700) / 10)),
        terrainConfidence: maybe(odd(Math.round(rand() * 100) / 100)),
      });
      if (hill) {
        expect(hill.text).not.toMatch(BAD);
        if (hill.kind === "drawn") {
          expect(hill.path).not.toMatch(/NaN|Infinity|undefined/);
          expect(numbers(hill.path)).toHaveLength(14);
        }
      }
      const monthly = maybe(
        Array.from({ length: rand() < 0.1 ? 11 : 12 }, () => odd(rand() * 300)),
      );
      const year = yearDrawing(
        monthly,
        {
          ...(rand() < 0.5 ? LOW : HIGH),
          bestSeason: maybe(["Oct–Feb", "Sep–Feb", "Jun–Sep", "Dec–Apr (driest)", ""][i % 5]),
        },
        maybe(Math.floor(rand() * 14) - 1),
      );
      if (year) {
        expect(year.text).not.toMatch(BAD);
        expect(year.cells).toHaveLength(12);
        for (const c of year.cells) {
          expect(c.opacity).toBeGreaterThanOrEqual(0.1);
          expect(c.opacity).toBeLessThanOrEqual(1);
        }
        for (const s of [...year.drier, ...year.guide]) {
          expect(s.from).toBeLessThanOrEqual(s.to);
          expect(s.from).toBeGreaterThanOrEqual(0);
          expect(s.to).toBeLessThanOrEqual(11);
        }
      }
    }
  });
});

describe("the committed dataset", () => {
  // Fixtures above are hand-picked; this is every record the app ships.
  type Row = HillInput & Parameters<typeof yearDrawing>[1] & { id: string; lng: number };
  const data = resolve(__dirname, "../data");
  const read = (name: string): unknown => JSON.parse(readFileSync(resolve(data, name), "utf8"));

  it("gives every record a clean drawing or a clean reason for none", () => {
    const treks = read("treks.json") as Row[];
    const climate = read("climate.json") as Record<string, MonthlyRain>;
    expect(treks.length).toBeGreaterThan(1000);
    const wrong: string[] = [];
    let drawn = 0;
    for (const t of treks) {
      const hill = hillDrawing(t);
      // The words for a dashed or missing hill blame low relief, so confidence
      // must be a measure of relief and nothing else (`computeTerrain`).
      if (t.reliefM !== undefined && t.reliefM >= 100 && t.terrainConfidence !== 1) {
        wrong.push(`${t.id}: relief ${t.reliefM} at confidence ${t.terrainConfidence}`);
      }
      if (hill && BAD.test(hill.text)) wrong.push(`${t.id}: ${hill.text}`);
      if (hill?.kind === "drawn") {
        drawn++;
        // x,y pairs: nothing leaves the box, so nothing is clipped or squashed.
        const n = numbers(hill.path);
        const inside = n.every((v, i) => v >= 0 && v <= (i % 2 === 0 ? HILL_BOX.w : HILL_BOX.h));
        if (n.length !== 14 || !inside) wrong.push(`${t.id}: ${hill.path}`);
      }
      const year = yearDrawing(climate[climateCellKey(t.lat, t.lng)], t, 11);
      if (year && BAD.test(year.text)) wrong.push(`${t.id}: ${year.text}`);
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    // The check above is vacuous if the fields were renamed under it.
    expect(drawn).toBeGreaterThan(treks.length / 2);
  }, 60_000);
});
