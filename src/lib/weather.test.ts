import { describe, it, expect, vi, afterEach } from "vitest";
import {
  dayLabel,
  getWeather,
  hasForecast,
  headingFor,
  istDate,
  parseWeather,
  rainText,
  weatherSummary,
} from "./weather";
import captured from "./__fixtures__/open-meteo-forecast.json";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("weatherSummary (WMO codes)", () => {
  it("maps known codes to human text", () => {
    expect(weatherSummary(0)).toMatch(/clear/i);
    expect(weatherSummary(61)).toMatch(/rain/i);
  });

  it("falls back gracefully for unknown codes", () => {
    expect(weatherSummary(999)).toBeTruthy();
  });
});

describe("parseWeather (pure, against a captured reply)", () => {
  it("extracts current conditions and eight days with rain and wind", () => {
    const w = parseWeather(captured.reply);
    expect(w.tempC).toBe(14.9);
    expect(w.summary).toBe("Overcast");
    expect(w.asOf).toBe("2026-12-24T23:45");
    expect(w.days).toHaveLength(8);
    expect(w.days[6]).toEqual({
      date: "2026-12-30",
      summary: "Drizzle",
      maxC: 24.5,
      minC: 14.6,
      rainMm: 1.5,
      rainChance: 57,
      windKmh: 15.8,
    });
    expect(hasForecast(w)).toBe(true);
  });

  it("leaves a missing value unknown rather than clear, dry or zero", () => {
    const w = parseWeather({
      current: { temperature_2m: 20 },
      daily: { time: ["2026-12-24"], temperature_2m_max: [null], precipitation_sum: [2] },
    });
    expect(w.summary).toBeUndefined();
    expect(w.asOf).toBeUndefined();
    expect(parseWeather({ current: { temperature_2m: null } }).tempC).toBeUndefined();
    expect(w.days[0]).toEqual({ date: "2026-12-24", rainMm: 2 });
  });

  it("knows an answer that holds no forecast, and drops days that say nothing", () => {
    expect(hasForecast(parseWeather({}))).toBe(false);
    expect(hasForecast(parseWeather(null))).toBe(false);
    const empty = parseWeather({ daily: { time: ["2026-12-24"], weather_code: [null] } });
    expect(empty.days).toEqual([]);
    expect(hasForecast(empty)).toBe(false);
  });
});

describe("days in India time", () => {
  it("turns over at midnight IST, not at midnight UTC", () => {
    expect(istDate(new Date("2026-12-24T18:29:59Z"))).toBe("2026-12-24");
    expect(istDate(new Date("2026-12-24T18:30:00Z"))).toBe("2026-12-25");
  });

  it("labels today, tomorrow, then the weekday and date", () => {
    const today = "2026-12-24"; // a Thursday
    expect(dayLabel("2026-12-24", today)).toBe("Today");
    expect(dayLabel("2026-12-25", today)).toBe("Tomorrow");
    expect(dayLabel("2026-12-26", today)).toBe("Sat 26");
    // A week on is the same weekday: the date tells them apart.
    expect(dayLabel("2026-12-31", today)).toBe("Thu 31");
    expect(dayLabel("2027-01-01", "2026-12-31")).toBe("Tomorrow");
  });
});

describe("headingFor", () => {
  const w = { tempC: 15, days: [] };
  const got = "2026-12-24T23:55";
  it('gives the time the conditions are for, never "now"', () => {
    const at = { ...w, asOf: "2026-12-24T23:45" };
    expect(headingFor(at, got, "2026-12-24")).toBe("Weather at 23:45 IST");
    expect(headingFor(at, got, "2026-12-25")).toBe("Weather at 23:45 IST, Thu 24");
  });

  it("says when it was fetched where the answer gives no time of its own", () => {
    expect(headingFor(w, got, "2026-12-24")).toBe("Weather fetched at 23:55 IST");
    const daysOnly = { asOf: "2026-12-24T23:45", days: [] };
    expect(headingFor(daysOnly, got, "2026-12-25")).toBe("Forecast fetched at 23:55 IST, Thu 24");
  });
});

describe("rainText", () => {
  it("gives the chance and the amount, and only what is known", () => {
    expect(rainText({ date: "x", rainChance: 57, rainMm: 1.5 })).toBe("57%, 1.5 mm");
    expect(rainText({ date: "x", rainChance: 0, rainMm: 0 })).toBe("0%, 0 mm");
    expect(rainText({ date: "x", rainMm: 23.4 })).toBe("23 mm");
    expect(rainText({ date: "x", rainChance: 12 })).toBe("12%");
    expect(rainText({ date: "x" })).toBe("");
  });
});

describe("getWeather (fetch wrapper)", () => {
  const answer = () => vi.fn().mockResolvedValue({ ok: true, json: async () => captured.reply });

  it("asks for India's days, enough of them for a whole weekend, at the summit's height", async () => {
    const fetchMock = answer();
    vi.stubGlobal("fetch", fetchMock);
    const w = await getWeather(13.3702, 77.6835, { elevationM: 1478 });
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.host).toBe("api.open-meteo.com");
    expect(url.searchParams.get("timezone")).toBe("Asia/Kolkata");
    // From a Sunday, the next Sunday is the eighth day.
    expect(url.searchParams.get("forecast_days")).toBe("8");
    expect(url.searchParams.get("elevation")).toBe("1478");
    // Every variable the reply was captured with, so the fixture stays honest.
    const asked = new URL(captured._url).searchParams;
    expect(url.searchParams.get("daily")).toBe(asked.get("daily"));
    expect(url.searchParams.get("current")).toBe(asked.get("current"));
    expect(w.tempC).toBe(14.9);
  });

  it("sends no elevation when the summit's height is unknown", async () => {
    const fetchMock = answer();
    vi.stubGlobal("fetch", fetchMock);
    await getWeather(13.5, 77.69);
    expect(fetchMock.mock.calls[0][0]).not.toContain("elevation");
  });

  it("rejects on a failed request so the caller can degrade", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503 }));
    await expect(getWeather(13.5, 77.69)).rejects.toThrow();
  });
});
