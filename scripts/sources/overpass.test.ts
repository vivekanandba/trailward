import { describe, it, expect, vi } from "vitest";
import { fetchOverpass, fetchOverpassPatiently } from "./overpass";
import { RATE_LIMIT_BACKOFF_MS, type fetchJson } from "./http";

// Error-path contract (spec 31): fetch failures fail over to the mirror, and a
// 200-with-remark server-side error is a FAILURE, never a silent empty result.
describe("fetchOverpass error paths", () => {
  const ok = { elements: [{ type: "node", id: 1, lat: 1, lon: 2 }] };

  it("fails over to the mirror when the primary endpoint throws", async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new Error("HTTP 504"))
      .mockResolvedValueOnce(ok) as unknown as typeof fetchJson;
    const json = (await fetchOverpass("q", fetchImpl)) as { elements: unknown[] };
    expect(json.elements).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("treats a 200 + runtime-error remark as a failure, not an empty result", async () => {
    const timedOut = {
      elements: [],
      remark: 'runtime error: Query timed out in "query" at line 1 after 181 seconds.',
    };
    const fetchImpl = vi.fn().mockResolvedValue(timedOut) as unknown as typeof fetchJson;
    await expect(fetchOverpass("q", fetchImpl)).rejects.toThrow(/remark/);
    // It tried the mirror too before giving up.
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("throws when every endpoint fails — callers must never see undefined", async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValue(new Error("HTTP 429")) as unknown as typeof fetchJson;
    await expect(fetchOverpass("q", fetchImpl)).rejects.toThrow("429");
  });

  it("names every endpoint's reason, not only the last one's", async () => {
    // The 2026-12-21 log showed the mirror's error alone; the primary's was lost.
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new Error("HTTP 502 at capacity"))
      .mockRejectedValueOnce(new Error("HTTP 200 not JSON")) as unknown as typeof fetchJson;
    await expect(fetchOverpass("q", fetchImpl)).rejects.toThrow(
      /overpass-api\.de: HTTP 502 at capacity.*overpass\.kumi\.systems: HTTP 200 not JSON/,
    );
  });
});

// A busy public instance turns requests away for a minute at a time (it says
// `Retry-After: 60`); the seconds-long backoff in http.ts is all one refusal.
describe("fetchOverpassPatiently (spec 10)", () => {
  /** A clock that only moves when slept on, or when an attempt says it took time. */
  const fakeClock = () => {
    const c = {
      t: 0,
      waits: [] as number[],
      now: () => c.t,
      sleep: async (ms: number) => {
        c.waits.push(ms);
        c.t += ms;
      },
    };
    return c;
  };

  it("waits out a busy spell and returns the answer", async () => {
    const clock = fakeClock();
    const attempt = vi.fn().mockRejectedValueOnce(new Error("busy")).mockResolvedValue("ok");
    const patience = { leftMs: 60 * 60_000 };
    expect(await fetchOverpassPatiently("q", patience, attempt, clock)).toBe("ok");
    expect(clock.waits).toEqual([RATE_LIMIT_BACKOFF_MS]);
    expect(patience.leftMs).toBe(60 * 60_000 - RATE_LIMIT_BACKOFF_MS);
  });

  it("gives up after a bounded number of growing waits, with the last reason", async () => {
    const clock = fakeClock();
    const attempt = vi.fn().mockRejectedValue(new Error("still busy"));
    await expect(
      fetchOverpassPatiently("q", { leftMs: 60 * 60_000 }, attempt, clock),
    ).rejects.toThrow("still busy");
    expect(attempt).toHaveBeenCalledTimes(4);
    expect(clock.waits).toEqual([1, 2, 4].map((n) => n * RATE_LIMIT_BACKOFF_MS));
  });

  it("shares one budget across queries, charged for slow retries too", async () => {
    // Without it, five regions of a day-long outage wait until the job's 6 h cap
    // cancels the run, and the regions that did work never land.
    const clock = fakeClock();
    const slow = vi.fn(async () => {
      clock.t += 200_000;
      throw new Error("busy");
    });
    const patience = { leftMs: RATE_LIMIT_BACKOFF_MS + 200_000 };
    await expect(fetchOverpassPatiently("a", patience, slow, clock)).rejects.toThrow("busy");
    expect(slow).toHaveBeenCalledTimes(2);
    expect(patience.leftMs).toBe(0);
    await expect(fetchOverpassPatiently("b", patience, slow, clock)).rejects.toThrow("busy");
    expect(slow).toHaveBeenCalledTimes(3); // the second query got its one try
  });
});
