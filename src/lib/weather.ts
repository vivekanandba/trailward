// Live weather via Open-Meteo (spec 06). Free, no key, CC-BY 4.0. Optional in
// the detail card: getWeather rejects on failure and useWeather says so.

/** One day of the forecast. A value the service did not give is absent. */
export interface DayForecast {
  /** The calendar day in India, "2026-12-24". */
  date: string;
  summary?: string;
  maxC?: number;
  minC?: number;
  rainMm?: number;
  /** The day's highest hourly chance of rain, per cent. */
  rainChance?: number;
  /** 10 m above open ground in the grid cell, not at a summit. */
  windKmh?: number;
}

export interface WeatherNow {
  /** The time in India `tempC` and `summary` are for, "2026-12-24T23:45". */
  asOf?: string;
  tempC?: number;
  summary?: string;
  days: DayForecast[];
}

const OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast";
const DAY_MS = 86_400_000;

// WMO weather interpretation codes → short human text (grouped by family).
export function weatherSummary(code: number): string {
  if (code === 0) return "Clear sky";
  if (code <= 2) return "Mostly clear";
  if (code === 3) return "Overcast";
  if (code <= 48) return "Fog";
  if (code <= 57) return "Drizzle";
  if (code <= 67) return "Rain";
  if (code <= 77) return "Snow";
  if (code <= 82) return "Rain showers";
  if (code <= 86) return "Snow showers";
  if (code <= 99) return "Thunderstorm";
  return "Unknown";
}

/** India's clock at an instant, whatever the device's zone: "2026-12-24T23:45". */
export function istTime(at: Date = new Date()): string {
  return new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 16);
}

/** The calendar day in India at an instant. */
export function istDate(at?: Date): string {
  return istTime(at).slice(0, 10);
}

/** "Today", "Tomorrow", then "Sat 26": the date tells a week on from today. */
export function dayLabel(date: string, today: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  const ahead = (day.getTime() - Date.parse(`${today}T00:00:00Z`)) / DAY_MS;
  if (ahead === 0) return "Today";
  if (ahead === 1) return "Tomorrow";
  const weekday = day.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
  return `${weekday} ${day.getUTCDate()}`;
}

/** What the current conditions are for: their own time, so an old answer never
 *  passes for "now". With no such time, or only days to show, when we `got` it. */
export function headingFor(
  { asOf, tempC, summary }: WeatherNow,
  got: string,
  today: string,
): string {
  const daysOnly = tempC === undefined && summary === undefined;
  const own = daysOnly ? undefined : asOf;
  const [date, time] = (own ?? got).split("T");
  return `${daysOnly ? "Forecast" : "Weather"}${own ? "" : " fetched"} at ${time} IST${date === today ? "" : `, ${dayLabel(date, today)}`}`;
}

/** "57%, 1.5 mm", or whichever half is known. */
export function rainText({ rainChance, rainMm }: DayForecast): string {
  const parts: string[] = [];
  if (rainChance !== undefined) parts.push(`${rainChance}%`);
  if (rainMm !== undefined) parts.push(`${rainMm < 10 ? rainMm : Math.round(rainMm)} mm`);
  return parts.join(", ");
}

/** Whether an answer said anything at all. */
export function hasForecast(w: WeatherNow): boolean {
  return w.tempC !== undefined || w.summary !== undefined || w.days.length > 0;
}

/** Pure parser: Open-Meteo JSON → WeatherNow. Missing stays missing, never 0. */
export function parseWeather(json: unknown): WeatherNow {
  const data = json as {
    current?: Record<string, unknown>;
    daily?: Record<string, unknown[] | undefined>;
  } | null;
  const num = (v: unknown) => (typeof v === "number" ? v : undefined);
  const sky = (v: unknown) => (typeof v === "number" ? weatherSummary(v) : undefined);
  const daily = data?.daily ?? {};
  const days = ((daily.time ?? []) as string[])
    .map(
      (date, i): DayForecast => ({
        date,
        summary: sky(daily.weather_code?.[i]),
        maxC: num(daily.temperature_2m_max?.[i]),
        minC: num(daily.temperature_2m_min?.[i]),
        rainMm: num(daily.precipitation_sum?.[i]),
        rainChance: num(daily.precipitation_probability_max?.[i]),
        windKmh: num(daily.wind_speed_10m_max?.[i]),
      }),
    )
    .filter((d) => Object.values(d).filter((v) => v !== undefined).length > 1);

  const asOf = data?.current?.time;
  return {
    asOf: typeof asOf === "string" ? asOf : undefined,
    tempC: num(data?.current?.temperature_2m),
    summary: sky(data?.current?.weather_code),
    days,
  };
}

/**
 * Fetch current weather and eight days for a point: from any weekday, that
 * holds the whole of the next weekend. With `elevationM` the service adjusts
 * its temperatures to that height; without it, to its own terrain model's.
 * Rejects on network/HTTP failure.
 */
export async function getWeather(
  lat: number,
  lng: number,
  { elevationM, signal }: { elevationM?: number; signal?: AbortSignal } = {},
): Promise<WeatherNow> {
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lng),
    current: "temperature_2m,weather_code",
    daily:
      "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max",
    forecast_days: "8",
    timezone: "Asia/Kolkata",
  });
  if (elevationM !== undefined) params.set("elevation", String(elevationM));
  const res = await fetch(`${OPEN_METEO_URL}?${params.toString()}`, { signal });
  if (!res.ok) throw new Error(`weather request failed: ${res.status}`);
  return parseWeather(await res.json());
}
