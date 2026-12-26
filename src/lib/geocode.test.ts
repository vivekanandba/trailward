import { describe, it, expect, vi, afterEach } from "vitest";
import { geocode, parseGeocode, resetGeocode } from "./geocode";

// A trimmed Nominatim /search response (lat/lon are strings in the real API).
const fixture = [
  {
    lat: "18.5204303",
    lon: "73.8567437",
    display_name: "Pune, Maharashtra, India",
    name: "Pune",
  },
  {
    lat: "not-a-number",
    lon: "73.0",
    display_name: "Broken row",
    name: "Broken",
  },
  {
    lat: "12.9716",
    lon: "77.5946",
    display_name: "Bengaluru, Karnataka, India",
  },
];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetGeocode();
});

describe("parseGeocode (pure)", () => {
  it("maps valid rows and coerces string coords to numbers", () => {
    const out = parseGeocode(fixture);
    expect(out[0]).toEqual({
      name: "Pune",
      lat: 18.5204303,
      lng: 73.8567437,
      displayName: "Pune, Maharashtra, India",
    });
  });

  it("drops rows with non-numeric coordinates", () => {
    expect(parseGeocode(fixture).some((r) => r.displayName === "Broken row")).toBe(false);
  });

  it("falls back to the first display_name segment when name is absent", () => {
    const out = parseGeocode(fixture);
    expect(out.find((r) => r.lat === 12.9716)?.name).toBe("Bengaluru");
  });

  it("returns [] for non-array input", () => {
    expect(parseGeocode({})).toEqual([]);
  });
});

describe("geocode (fetch wrapper)", () => {
  it("does not fetch for an empty/whitespace query", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await geocode("   ")).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches Nominatim and returns parsed results", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => fixture,
    });
    vi.stubGlobal("fetch", fetchMock);

    const out = await geocode("Pune");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain("nominatim.openstreetmap.org");
    expect(out[0].name).toBe("Pune");
  });

  it("prefers India without excluding the rest of the world", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => fixture });
    vi.stubGlobal("fetch", fetchMock);
    await geocode("Salem");
    const p = new URL(fetchMock.mock.calls[0][0]).searchParams;
    expect(p.get("viewbox")).toBe("68,37.5,97.5,6");
    expect(p.get("bounded")).toBeNull(); // bounded=1 would hide every other country
    expect(p.get("countrycodes")).toBeNull();
  });

  // [] means "searched, and there is no such place". A failure is not that.
  it("throws, naming the connection, when the request never got out", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(geocode("Pune")).rejects.toThrow(/check your connection/i);
  });

  it("throws, naming the service, on a refusal or an unreadable answer", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 429 }));
    await expect(geocode("Pune")).rejects.toThrow(/isn't answering/i);
    resetGeocode();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
    await expect(geocode("Pune")).rejects.toThrow(/isn't answering/i);
  });

  it("answers a repeated search from memory, but asks again after a failure", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValue({ ok: true, json: async () => fixture });
    vi.stubGlobal("fetch", fetchMock);
    await expect(geocode("Pune")).rejects.toThrow();
    const again = geocode("Pune");
    await vi.advanceTimersByTimeAsync(1000);
    expect((await again)[0].name).toBe("Pune");
    expect((await geocode(" pune "))[0].name).toBe("Pune");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("never sends two requests within a second (Nominatim policy)", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => fixture });
    vi.stubGlobal("fetch", fetchMock);
    void geocode("Pune");
    void geocode("Salem");
    void geocode("Manali");
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("does not send a search that was dropped while it waited its turn", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => fixture });
    vi.stubGlobal("fetch", fetchMock);
    await geocode("Pune");
    const dropped = new AbortController();
    const waiting = geocode("Salem", dropped.signal).catch(() => "dropped");
    dropped.abort();
    // Nor does it hold a turn: the search that replaced it goes at one second.
    void geocode("Manali");
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await waiting).toBe("dropped");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toContain("Manali");
  });

  it("stops a request already sent when its search is dropped", async () => {
    const fetchMock = vi.fn<typeof fetch>(() => new Promise(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    const search = new AbortController();
    void geocode("Pune", search.signal);
    const sent = fetchMock.mock.calls[0][1]!.signal!;
    expect(sent.aborted).toBe(false);
    search.abort();
    expect(sent.aborted).toBe(true);
  });

  it("gives up on a service that never answers, and says so", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_, fail) =>
            init.signal!.addEventListener("abort", () => fail(new Error("aborted"))),
          ),
      ),
    );
    const said = geocode("Pune").catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await said).toMatch(/isn't answering/i);
  });
});
