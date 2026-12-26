import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useWeather } from "./useWeather";
import captured from "./__fixtures__/open-meteo-forecast.json";

interface Call {
  url: string;
  signal: AbortSignal;
  answer(body: unknown): Promise<void>;
  fail(): Promise<void>;
}
let calls: Call[];

const setOnline = (on: boolean) => vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(on);

/** The captured reply, with its current temperature replaced to tell two apart. */
const replyAt = (tempC: number) => ({
  ...captured.reply,
  current: { ...captured.reply.current, temperature_2m: tempC },
});

beforeEach(() => {
  calls = [];
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-24T18:25:00Z")); // 23:55 IST, Thursday
  vi.stubGlobal("fetch", (url: string, init: { signal: AbortSignal }) => {
    return new Promise((resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(new Error("aborted")));
      calls.push({
        url,
        signal: init.signal,
        answer: (body) => act(async () => resolve({ ok: true, json: async () => body })),
        fail: () => act(async () => reject(new TypeError("Failed to fetch"))),
      });
    });
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useWeather (spec 06)", () => {
  it("loads, then gives the forecast and India's date", async () => {
    const { result } = renderHook(() => useWeather(13.37, 77.68, 1478));
    expect(result.current.status).toBe("loading");
    expect(calls[0].url).toContain("elevation=1478");
    await calls[0].answer(captured.reply);
    expect(result.current).toMatchObject({ status: "ready", today: "2026-12-24" });
    expect(result.current.weather?.days).toHaveLength(8);
  });

  it("never shows one trek's weather on another", async () => {
    const seen: string[] = [];
    const { result, rerender } = renderHook(
      ({ lat }) => {
        const w = useWeather(lat, 77);
        seen.push(`${lat}:${w.weather?.tempC ?? w.status}`);
        return w;
      },
      { initialProps: { lat: 10 } },
    );
    await calls[0].answer(replyAt(1));
    rerender({ lat: 11 });
    // Not even in the first render, before the effect has run.
    expect(seen).not.toContain("11:1");
    expect(result.current.status).toBe("loading");

    rerender({ lat: 12 });
    expect(calls[1].signal.aborted).toBe(true);
    await calls[2].answer(replyAt(3));
    expect(result.current.weather?.tempC).toBe(3);
  });

  it("ignores a late answer even when the request could not be stopped", async () => {
    const resolvers: ((v: unknown) => void)[] = [];
    vi.stubGlobal("fetch", () => new Promise((r) => resolvers.push(r)));
    const { result, rerender } = renderHook(({ lat }) => useWeather(lat, 77), {
      initialProps: { lat: 10 },
    });
    rerender({ lat: 11 });
    await act(async () => resolvers[1]({ ok: true, json: async () => replyAt(2) }));
    await act(async () => resolvers[0]({ ok: true, json: async () => replyAt(1) }));
    expect(result.current.weather?.tempC).toBe(2);
  });

  it("tells a failed request from an answer with no forecast in it", async () => {
    const a = renderHook(() => useWeather(10, 77));
    await calls[0].fail();
    expect(a.result.current.status).toBe("failed");
    const b = renderHook(() => useWeather(11, 77));
    await calls[1].answer({});
    expect(b.result.current.status).toBe("unavailable");
  });

  it("gives up on a request that never answers", async () => {
    const { result } = renderHook(() => useWeather(10, 77));
    await act(async () => vi.advanceTimersByTime(14_999));
    expect(result.current.status).toBe("loading");
    await act(async () => vi.advanceTimersByTime(1));
    expect(result.current.status).toBe("failed");
  });

  it("says offline, and asks again when the connection returns", async () => {
    const online = setOnline(false);
    const { result } = renderHook(() => useWeather(10, 77));
    await calls[0].fail();
    expect(result.current.status).toBe("offline");
    online.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event("online")));
    expect(result.current.status).toBe("loading");
    await calls[1].answer(captured.reply);
    expect(result.current.status).toBe("ready");
    // A forecast already on screen is not fetched again by a flapping signal.
    act(() => void window.dispatchEvent(new Event("online")));
    expect(calls).toHaveLength(2);
  });

  it("asks again after an hour, and shows the old answer with its own time meanwhile", async () => {
    vi.setSystemTime(new Date("2026-12-24T06:00:00Z")); // 11:30 IST
    const { result } = renderHook(() => useWeather(10, 77));
    await calls[0].answer(replyAt(1));
    await act(async () => vi.advanceTimersByTime(59 * 60_000));
    expect(calls).toHaveLength(1);
    await act(async () => vi.advanceTimersByTime(2 * 60_000));
    expect(calls).toHaveLength(2);
    expect(result.current).toMatchObject({ status: "ready", weather: { tempC: 1 } });
    // A refresh that fails keeps what there was, and an hour later asks again.
    expect(result.current.got).toBe("2026-12-24T11:30");
    await calls[1].fail();
    expect(result.current).toMatchObject({ status: "ready", lost: true, weather: { tempC: 1 } });
    expect(result.current.got).toBe("2026-12-24T11:30"); // still the old answer's
    await act(async () => vi.advanceTimersByTime(61 * 60_000));
    await calls[2].answer(replyAt(3));
    expect(result.current).toMatchObject({ lost: false, weather: { tempC: 3 } });
  });

  it("asks nothing while hidden, and once when shown with an old answer", async () => {
    vi.setSystemTime(new Date("2026-12-24T06:00:00Z"));
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const show = () => act(() => void document.dispatchEvent(new Event("visibilitychange")));
    renderHook(() => useWeather(10, 77));
    await calls[0].answer(captured.reply);
    show(); // a fresh answer is not asked for again
    expect(calls).toHaveLength(1);
    hidden.mockReturnValue(true);
    await act(async () => vi.advanceTimersByTime(5 * 3_600_000));
    expect(calls).toHaveLength(1);
    hidden.mockReturnValue(false);
    show();
    show();
    expect(calls).toHaveLength(2);
  });

  it("asks again when a person says so, and says it is loading", async () => {
    const { result } = renderHook(() => useWeather(10, 77));
    await calls[0].fail();
    act(() => result.current.retry());
    expect(result.current.status).toBe("loading");
    await calls[1].answer(captured.reply);
    expect(result.current.status).toBe("ready");
  });

  it("ignores a late failure from the trek before", async () => {
    const rejects: ((e: Error) => void)[] = [];
    vi.stubGlobal("fetch", () => new Promise((_, r) => rejects.push(r)));
    const { result, rerender } = renderHook(({ lat }) => useWeather(lat, 77), {
      initialProps: { lat: 10 },
    });
    rerender({ lat: 11 });
    rerender({ lat: 10 });
    // The first request for 10 fails late; the second is still being waited for.
    await act(async () => rejects[0](new Error("late")));
    expect(result.current.status).toBe("loading");
  });

  it("drops yesterday and asks again when midnight passes in India", async () => {
    const { result } = renderHook(() => useWeather(10, 77));
    await calls[0].answer(captured.reply);
    await act(async () => vi.advanceTimersByTime(6 * 60_000));
    expect(result.current.today).toBe("2026-12-25");
    expect(calls).toHaveLength(2);
    // The same reply, as if served from just before midnight.
    await calls[1].answer(captured.reply);
    expect(result.current.weather?.days[0].date).toBe("2026-12-25");
  });

  it("notices the new day when a sleeping tab is shown again", async () => {
    const { result } = renderHook(() => useWeather(10, 77));
    await calls[0].answer(captured.reply);
    vi.setSystemTime(new Date("2026-12-25T06:00:00Z")); // timers slept through midnight
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(result.current.today).toBe("2026-12-25");
  });

  it("has the right day after a sleep that no event announced", async () => {
    vi.setSystemTime(new Date("2026-12-24T08:30:00Z")); // 14:00 IST
    const { result } = renderHook(() => useWeather(10, 77));
    await calls[0].answer(captured.reply);
    vi.setSystemTime(new Date("2026-12-25T01:30:00Z")); // 07:00 IST: timers stood still
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(result.current.today).toBe("2026-12-25");
    expect(result.current.weather?.days[0].date).toBe("2026-12-25");
    expect(calls).toHaveLength(2);
  });

  it("has the right day when the answer itself arrives after a sleep", async () => {
    const { result } = renderHook(() => useWeather(10, 77));
    vi.setSystemTime(new Date("2026-12-25T01:30:00Z"));
    await calls[0].answer(captured.reply);
    expect(result.current.today).toBe("2026-12-25");
    expect(result.current.weather?.days[0].date).toBe("2026-12-25");
  });

  it("has the right day when a request fails after a sleep", async () => {
    const { result } = renderHook(() => useWeather(10, 77));
    vi.setSystemTime(new Date("2026-12-25T01:30:00Z"));
    await calls[0].fail();
    expect(result.current.today).toBe("2026-12-25");
  });

  it("stops reading the clock when the card closes", async () => {
    const { unmount } = renderHook(() => useWeather(10, 77));
    await calls[0].answer(captured.reply);
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps refreshing after the clock is set back", async () => {
    vi.setSystemTime(new Date("2026-12-24T06:00:00Z"));
    renderHook(() => useWeather(10, 77));
    await calls[0].answer(captured.reply);
    vi.setSystemTime(new Date("2026-12-24T05:55:00Z"));
    await act(async () => vi.advanceTimersByTime(70 * 60_000));
    expect(calls).toHaveLength(2);
  });

  it("does not wait for the old time when the clock is set back by hours", async () => {
    vi.setSystemTime(new Date("2026-12-24T12:00:00Z"));
    renderHook(() => useWeather(10, 77));
    await calls[0].answer(captured.reply);
    vi.setSystemTime(new Date("2026-12-24T06:00:00Z"));
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(calls).toHaveLength(2);
  });

  it("says a new trek's forecast failed, though the last trek's had come", async () => {
    const { result, rerender } = renderHook(({ lat }) => useWeather(lat, 77), {
      initialProps: { lat: 10 },
    });
    await calls[0].answer(replyAt(1));
    rerender({ lat: 11 });
    await calls[1].fail();
    expect(result.current.status).toBe("failed");
  });

  it("leaves no timer behind", async () => {
    const { unmount } = renderHook(() => useWeather(10, 77));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(calls[0].signal.aborted).toBe(true);
  });
});
