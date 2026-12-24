import { useCallback, useEffect, useState } from "react";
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
  /** Ask again now. */
  retry(): void;
}

const TIMEOUT_MS = 15_000;
/** The service renews current conditions every 15 minutes; hourly is enough for
 *  a card left open, and stays far inside its free limit. */
const REFRESH_MS = 3_600_000;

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

/**
 * Live weather for one summit (spec 06), asked for again on a new day and when
 * the answer is an hour old. Until a new answer comes the old one stays, with
 * the time it is for.
 */
export function useWeather(lat: number, lng: number, elevationM?: number): WeatherState {
  const today = useIstToday();
  const [attempt, setAttempt] = useState(0);
  // The answer carries the place it belongs to, so a render between two treks
  // shows "loading" and never the last trek's weather.
  const place = [lat, lng, elevationM].join();
  const [answer, setAnswer] = useState<{
    place: string;
    status: WeatherStatus;
    weather?: WeatherNow;
    /** The last request failed, whatever is still shown. */
    lost?: boolean;
  }>();

  const retry = useCallback(() => {
    setAnswer((a) => (a?.weather ? a : undefined));
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    const request = new AbortController();
    const timer = setTimeout(() => request.abort(), TIMEOUT_MS);
    getWeather(lat, lng, { elevationM, signal: request.signal })
      .then((weather) => {
        if (!active) return;
        setAnswer(
          hasForecast(weather)
            ? { place, status: "ready", weather }
            : { place, status: "unavailable" },
        );
      })
      .catch(() => {
        if (!active) return;
        const status = navigator.onLine === false ? "offline" : "failed";
        setAnswer((a) =>
          a?.place === place && a.weather ? { ...a, lost: true } : { place, status, lost: true },
        );
      })
      .finally(() => clearTimeout(timer));
    return () => {
      active = false;
      clearTimeout(timer);
      request.abort();
    };
  }, [place, today, attempt, lat, lng, elevationM]);

  const current = answer?.place === place ? answer : undefined;

  // Each answer is asked for again once: when an hour old and on screen, or,
  // if the request failed, when the connection returns.
  useEffect(() => {
    if (!current) return;
    const due = Date.now() + REFRESH_MS;
    const stop = () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", again);
    };
    const again = () => {
      stop();
      retry();
    };
    const check = () => {
      if (!document.hidden && Date.now() >= due) again();
    };
    // A second late, so a timer that fires early still finds it due.
    const timer = setTimeout(check, REFRESH_MS + 1000);
    document.addEventListener("visibilitychange", check);
    if (current.lost) window.addEventListener("online", again);
    return stop;
  }, [current, retry]);

  const weather = current?.weather && {
    ...current.weather,
    days: current.weather.days.filter((d) => d.date >= today),
  };
  return { status: current?.status ?? "loading", weather, today, retry };
}
