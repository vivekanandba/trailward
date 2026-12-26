import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { onDemand, preloadTrekDetail } from "./trekDetailChunk";

describe("onDemand", () => {
  it("fetches once however many ask, and has the value ready after", async () => {
    const fetchIt = vi.fn(async () => "panel");
    const chunk = onDemand(fetchIt);
    expect(chunk.ready()).toBeUndefined();
    await Promise.all([chunk.load(), chunk.load()]);
    await chunk.load();
    expect(chunk.ready()).toBe("panel");
    expect(fetchIt).toHaveBeenCalledTimes(1);
  });

  it("forgets a failure, so the next ask fetches again", async () => {
    const fetchIt = vi.fn(async () => "panel").mockRejectedValueOnce(new TypeError("404"));
    const chunk = onDemand(fetchIt);
    await expect(chunk.load()).rejects.toThrow("404");
    expect(chunk.ready()).toBeUndefined();
    await expect(chunk.load()).resolves.toBe("panel");
  });
});

describe("preloadTrekDetail", () => {
  const chunk = { load: vi.fn(async () => undefined as unknown) };
  let idle: (() => void) | undefined;
  let stop: () => void;

  beforeEach(() => {
    chunk.load.mockClear();
    idle = undefined;
    vi.stubGlobal("requestIdleCallback", (fn: () => void) => {
      idle = fn;
      return 1;
    });
    vi.stubGlobal("cancelIdleCallback", () => {
      idle = undefined;
    });
  });
  afterEach(() => {
    stop();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
    window.history.replaceState(null, "", "/");
  });

  it("waits for the page to go idle", () => {
    stop = preloadTrekDetail(chunk);
    expect(chunk.load).not.toHaveBeenCalled();
    idle!();
    expect(chunk.load).toHaveBeenCalledTimes(1);
  });

  it("does not compete with a page that is still loading", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    stop = preloadTrekDetail(chunk);
    expect(idle).toBeUndefined();
    window.dispatchEvent(new Event("load"));
    expect(idle).toBeDefined();
  });

  it("uses a timer where there is no requestIdleCallback (Safari)", () => {
    vi.unstubAllGlobals();
    vi.useFakeTimers();
    stop = preloadTrekDetail(chunk);
    expect(chunk.load).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(chunk.load).toHaveBeenCalledTimes(1);
  });

  it.each(["pointerover", "keydown"])("goes at the first %s, once", (type) => {
    stop = preloadTrekDetail(chunk);
    window.dispatchEvent(new Event(type));
    window.dispatchEvent(new Event(type));
    expect(chunk.load).toHaveBeenCalledTimes(1);
    expect(idle).toBeUndefined();
  });

  it("goes at once for a link straight to a trek", () => {
    window.history.replaceState(null, "", "/?sel=skandagiri");
    stop = preloadTrekDetail(chunk);
    expect(chunk.load).toHaveBeenCalledTimes(1);
  });

  it("stays silent when it fails: nobody has asked yet", async () => {
    // A plain function: a vi.fn would handle the rejection itself. Unhandled, it
    // fails the run.
    const load = () => Promise.reject(new TypeError("offline"));
    stop = preloadTrekDetail({ load });
    idle!();
    await new Promise((r) => setTimeout(r));
  });

  it("can be undone", () => {
    stop = preloadTrekDetail(chunk);
    stop();
    window.dispatchEvent(new Event("pointerover"));
    expect(idle).toBeUndefined();
    expect(chunk.load).not.toHaveBeenCalled();
  });
});
