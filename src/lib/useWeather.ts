import { useCallback, useEffect, useState } from "react";
import { getWeather, hasForecast, istDate, istTime, type WeatherNow } from "./weather";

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
  /** When `weather` was fetched, on India's clock. */
  got?: string;
  /** The last request failed, whatever is still shown. */
  lost: boolean;
  /** The calendar day in India. */
  today: string;
  /** Ask again now. */
  retry(): void;
}

const TIMEOUT_MS = 15_000;
/** The service renews current conditions every 15 minutes; hourly is enough for
 *  a card left open, and stays far inside its free limit. */
const REFRESH_MS = 3_600_000;
/** How often an open card reads the clock. One long timer would be wrong after
 *  a sleep, which stops timers, and after the clock is changed. */
const CHECK_MS = 60_000;

/**
 * Live weather for one summit (spec 06), asked for again on a new day and when
 * the answer is an hour old. Until a new answer comes the old one stays, with
 * the time it is for.
 */
export function useWeather(lat: number, lng: number, elevationM?: number): WeatherState {
  const [today, setToday] = useState(() => istDate());
  const [attempt, setAttempt] = useState(0);
  // The answer carries the place it belongs to, so a render between two treks
  // shows "loading" and never the last trek's weather.
  const place = [lat, lng, elevationM].join();
  const [answer, setAnswer] = useState<{
    place: string;
    status: WeatherStatus;
    weather?: WeatherNow;
    got?: string;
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
        setToday(istDate());
        setAnswer(
          hasForecast(weather)
            ? { place, status: "ready", weather, got: istTime() }
            : { place, status: "unavailable" },
        );
      })
      .catch(() => {
        if (!active) return;
        setToday(istDate());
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

  // While an answer is held: keep India's date right, and ask again once, when
  // it is an hour old and on screen or, if the request failed, when the
  // connection returns.
  useEffect(() => {
    if (!current) return;
    const since = Date.now();
    const stop = () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", again);
    };
    const again = () => {
      stop();
      retry();
    };
    const check = () => {
      setToday(istDate());
      // Either way round, so a clock set back cannot put it off for good.
      if (!document.hidden && Math.abs(Date.now() - since) >= REFRESH_MS) again();
    };
    const timer = setInterval(check, CHECK_MS);
    document.addEventListener("visibilitychange", check);
    if (current.lost) window.addEventListener("online", again);
    return stop;
  }, [current, retry]);

  const weather = current?.weather && {
    ...current.weather,
    days: current.weather.days.filter((d) => d.date >= today),
  };
  return {
    status: current?.status ?? "loading",
    weather,
    got: current?.got,
    lost: !!current?.lost,
    today,
    retry,
  };
}
