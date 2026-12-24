import { useEffect, useState } from "react";
import { getWeather, hasForecast, istDate, type WeatherNow } from "./weather";

/**
 * - `failed`: the request did not get an answer;
 * - `offline`: the same, while the device says it has no connection;
 * - `unavailable`: the service answered, with no forecast in it.
 */
export type WeatherStatus = "loading" | "ready" | "failed" | "offline" | "unavailable";

export interface WeatherState {
  status: WeatherStatus;
  /** Set only when `ready`; its days start no earlier than `today`. */
  weather?: WeatherNow;
  /** The calendar day in India. */
  today: string;
}

const TIMEOUT_MS = 15_000;

/** India's date, moving on at its midnight and when a sleeping tab wakes. */
function useIstToday(): string {
  const [today, setToday] = useState(() => istDate());
  useEffect(() => {
    const sync = () => setToday(istDate());
    const midnight = Date.parse(`${today}T00:00:00+05:30`) + 86_400_000;
    // A second late, so a timer that fires early cannot read the old day.
    const timer = setTimeout(sync, midnight - Date.now() + 1000);
    document.addEventListener("visibilitychange", sync);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [today]);
  return today;
}

/** Live weather for one summit (spec 06), asked for again on a new day. */
export function useWeather(lat: number, lng: number, elevationM?: number): WeatherState {
  const today = useIstToday();
  const [attempt, setAttempt] = useState(0);
  // The answer carries the question it belongs to, so a render between two
  // treks shows "loading" and never the last trek's weather.
  const key = [lat, lng, elevationM, today, attempt].join();
  const [answer, setAnswer] = useState<{
    key: string;
    status: WeatherStatus;
    weather?: WeatherNow;
  }>();

  useEffect(() => {
    let active = true;
    const request = new AbortController();
    const timer = setTimeout(() => request.abort(), TIMEOUT_MS);
    getWeather(lat, lng, { elevationM, signal: request.signal })
      .then((weather) => {
        if (!active) return;
        setAnswer(
          hasForecast(weather) ? { key, status: "ready", weather } : { key, status: "unavailable" },
        );
      })
      .catch(() => {
        if (active) setAnswer({ key, status: navigator.onLine === false ? "offline" : "failed" });
      })
      .finally(() => clearTimeout(timer));
    return () => {
      active = false;
      clearTimeout(timer);
      request.abort();
    };
  }, [key, lat, lng, elevationM]);

  const current = answer?.key === key ? answer : undefined;
  const status = current?.status ?? "loading";

  // Ask again when the connection returns, but only if there is nothing to show.
  const unanswered = status === "offline" || status === "failed";
  useEffect(() => {
    if (!unanswered) return;
    const retry = () => setAttempt((n) => n + 1);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [unanswered]);

  const weather = current?.weather && {
    ...current.weather,
    days: current.weather.days.filter((d) => d.date >= today),
  };
  return { status, weather, today };
}
