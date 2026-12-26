// The App's own wiring under slow, partial and hostile conditions: a location
// that arrives late, map cells that fail, a browser that refuses URL writes.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";
import { loadCellsReport } from "./lib/cells";

vi.mock("./components/TrekMap", () => ({
  default: () => <div data-testid="trek-map" />,
}));
vi.mock("./lib/cells", () => ({ loadCellsReport: vi.fn() }));

const loader = vi.mocked(loadCellsReport);
const peak = (id: string, name: string) => ({
  id,
  name,
  lat: 13.0,
  lng: 77.6,
  tier: "curated" as const,
  sources: ["https://example.org"],
  verified: true,
});
const TREKS = [peak("a", "Alpha Hill"), peak("b", "Beta Hill")];

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  loader.mockReset();
  loader.mockResolvedValue({ treks: TREKS, wanted: 1, missing: 0 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const setRadius = (km: number) =>
  fireEvent.change(screen.getByLabelText("Search radius in kilometres"), {
    target: { value: String(km) },
  });
const back = async () => {
  const popped = new Promise((r) => window.addEventListener("popstate", r, { once: true }));
  window.history.back();
  await act(async () => void (await popped));
};
const originBox = () => screen.getByLabelText("Search for an origin place");

describe("a location that arrives late (spec 34)", () => {
  /** A device that answers only when told to. */
  function slowDevice(permission: "granted" | "prompt") {
    let answer!: () => void;
    const getCurrentPosition = vi.fn((ok: PositionCallback) => {
      answer = () => ok({ coords: { latitude: 15.85, longitude: 74.5 } } as GeolocationPosition);
    });
    for (const [key, value] of Object.entries({
      permissions: { query: async () => ({ state: permission }) },
      geolocation: { getCurrentPosition },
    })) {
      Object.defineProperty(navigator, key, { value, configurable: true });
    }
    return {
      asked: () => waitFor(() => expect(getCurrentPosition).toHaveBeenCalled()),
      answer: () => act(async () => answer()),
    };
  }

  afterEach(() => {
    // jsdom has neither, so taking the stubs away restores it.
    Reflect.deleteProperty(navigator, "permissions");
    Reflect.deleteProperty(navigator, "geolocation");
  });

  it("moves the origin when nothing was picked meanwhile", async () => {
    const device = slowDevice("granted");
    render(<App />);
    await device.asked();
    await device.answer();
    expect(originBox()).toHaveAttribute("placeholder", expect.stringContaining("My location"));
  });

  it.each(["Pune", "Bengaluru"])(
    "does not replace %s, picked while it was awaited",
    async (city) => {
      const device = slowDevice("granted");
      render(<App />);
      await device.asked();
      // Bengaluru is already the origin: choosing it is still a choice.
      fireEvent.click(screen.getByRole("button", { name: city }));
      await device.answer();
      expect(originBox()).toHaveAttribute("placeholder", expect.stringContaining(city));
    },
  );

  it("does not close a peak opened while it was awaited", async () => {
    const device = slowDevice("granted");
    render(<App />);
    await device.asked();
    fireEvent.click(await screen.findByText("Alpha Hill"));
    await device.answer();
    expect(screen.getByRole("heading", { name: "Alpha Hill" })).toBeInTheDocument();
    expect(originBox()).toHaveAttribute("placeholder", expect.stringContaining("Bengaluru"));
  });

  it.each([0, 1])("a later pick also wins over 'Use my location' (button %i)", async (i) => {
    const device = slowDevice("prompt"); // 0 = the header pin, 1 = the nudge
    render(<App />);
    await screen.findByText(/Seeing treks near/);
    fireEvent.click(screen.getAllByRole("button", { name: "Use my location" })[i]);
    await device.asked();
    fireEvent.click(screen.getByRole("button", { name: "Pune" }));
    await device.answer();
    expect(originBox()).toHaveAttribute("placeholder", expect.stringContaining("Pune"));
  });

  it("choosing the same place again also wins over the header pin", async () => {
    const device = slowDevice("prompt");
    render(<App />);
    const pune = screen.getByRole("button", { name: "Pune" });
    fireEvent.click(pune);
    fireEvent.click(screen.getAllByRole("button", { name: "Use my location" })[0]);
    await device.asked();
    fireEvent.click(pune);
    await device.answer();
    expect(originBox()).toHaveAttribute("placeholder", expect.stringContaining("Pune"));
  });

  it("does not replace a place gone Back to while it was awaited", async () => {
    window.history.pushState(null, "", "/?oid=pune&olat=18.52040&olng=73.85670&on=Pune");
    window.history.pushState(null, "", "/");
    const device = slowDevice("granted");
    render(<App />);
    await device.asked();
    await back();
    await device.answer();
    expect(originBox()).toHaveAttribute("placeholder", expect.stringContaining("Pune"));
  });
});

describe("one of several map cells fails (spec 44 R11)", () => {
  it("keeps the peaks that loaded, says the list is partial, and retries", async () => {
    loader.mockResolvedValueOnce({ treks: [TREKS[0]], wanted: 3, missing: 1 });
    render(<App />);
    expect(await screen.findByText("Alpha Hill")).toBeInTheDocument();
    expect(screen.getByText(/1 part of this area could not load/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Beta Hill")).toBeInTheDocument();
    expect(screen.queryByText(/could not load/)).not.toBeInTheDocument();
  });
});

describe("a browser that refuses URL writes (spec 05)", () => {
  it.each([
    [
      "throws, as Safari and Firefox do",
      () => {
        throw new DOMException("too many calls", "SecurityError");
      },
    ],
    ["silently ignores the call, as Chrome does", () => {}],
  ])("keeps running and catches the URL up when it %s", async (_how, refuse) => {
    render(<App />);
    await screen.findByText("Alpha Hill");
    vi.useFakeTimers();
    const spy = vi.spyOn(window.history, "replaceState").mockImplementation(refuse);
    setRadius(90);
    setRadius(80);
    expect(screen.getByLabelText("Search radius in kilometres")).toHaveValue("80");
    expect(window.location.search).not.toContain("r=");
    spy.mockRestore();
    act(() => void vi.advanceTimersByTime(1000));
    expect(window.location.search).toContain("r=80");
  });
});

describe("dragging the radius (spec 30)", () => {
  const radii = () => loader.mock.calls.map((c) => c[2]);

  it("loads once, for where the drag stopped, and reads as loading until then", async () => {
    render(<App />);
    await screen.findByText("Alpha Hill");
    vi.useFakeTimers();
    for (const km of [150, 200, 350, 500, 495]) {
      setRadius(km);
      act(() => void vi.advanceTimersByTime(50));
    }
    expect(radii()).toEqual([100]);
    expect(document.getElementById("results")).toHaveAttribute("aria-busy", "true");
    await act(async () => void vi.advanceTimersByTime(300));
    expect(radii()).toEqual([100, 495]);
    expect(document.getElementById("results")).toHaveAttribute("aria-busy", "false");
  });

  it("does not wait when the radius shrinks: those cells are already here", async () => {
    render(<App />);
    await screen.findByText("Alpha Hill");
    setRadius(50);
    expect(radii()).toEqual([100, 50]);
  });

  it("does not wait when the place changes", async () => {
    render(<App />);
    await screen.findByText("Alpha Hill");
    setRadius(200);
    fireEvent.click(screen.getByRole("button", { name: "Pune" }));
    expect(radii()).toEqual([100, 200]);
    expect(loader.mock.calls[1][0]).toBeCloseTo(18.52, 1);
  });
});

describe("Back after a panel (spec 33)", () => {
  const open = async (name: string) => {
    fireEvent.click((await screen.findAllByText(name))[0]);
    await waitFor(() => expect(window.location.search).toContain("sel="));
  };
  const close = () => fireEvent.click(screen.getByRole("button", { name: "Close details" }));
  const closed = () => waitFor(() => expect(window.location.search).not.toContain("sel="));
  /** Start on an entry of our own, so "where Back lands" is readable. */
  const start = async () => {
    window.history.pushState(null, "", "/?r=60");
    window.history.pushState(null, "", "/");
    render(<App />);
    await screen.findByText("Alpha Hill");
  };

  it("closing with the button leaves no dead entry behind", async () => {
    await start();
    for (const name of ["Alpha Hill", "Beta Hill"]) {
      await open(name);
      close();
      await closed();
    }
    // One Back leaves this view; it used to take one more per panel closed.
    await back();
    expect(window.location.search).toContain("r=60");
  });

  it("keeps filters changed while the panel was open", async () => {
    await start();
    await open("Alpha Hill");
    setRadius(50);
    close();
    await closed();
    await waitFor(() => expect(window.location.search).toContain("r=50"));
    expect(screen.getByLabelText("Search radius in kilometres")).toHaveValue("50");
  });

  it("Back closes the panel, and the place left behind stays reachable", async () => {
    await start();
    await open("Alpha Hill");
    await back();
    expect(screen.queryByRole("heading", { name: "Alpha Hill" })).not.toBeInTheDocument();
    // Picking a place closes the panel too, but that is a move, not a close.
    await open("Alpha Hill");
    fireEvent.click(screen.getByRole("button", { name: "Pune" }));
    await closed();
    expect(window.location.search).toContain("on=Pune");
    await back();
    expect(window.location.search).toContain("on=Bengaluru");
  });

  it("a peak opened while the close is still settling gets its own entry", async () => {
    await start();
    await open("Alpha Hill");
    close();
    fireEvent.click(screen.getAllByText("Beta Hill")[0]);
    await waitFor(() => expect(window.location.search).toContain("sel=b"));
    await back();
    expect(window.location.search).not.toContain("sel=");
    expect(window.location.search).not.toContain("r=60");
  });

  it("closing a peak opened by its link does not leave the page", async () => {
    window.history.pushState(null, "", "/?r=60");
    window.history.pushState(null, "", "/?sel=a");
    const goBack = vi.spyOn(window.history, "back");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Close details" }));
    await closed();
    expect(goBack).not.toHaveBeenCalled(); // the entry before it is not ours
  });

  it("goes on writing the URL when the Back never lands", async () => {
    await start();
    await open("Alpha Hill");
    vi.useFakeTimers();
    vi.spyOn(window.history, "back").mockImplementation(() => {});
    close();
    expect(window.location.search).toContain("sel=a");
    act(() => void vi.advanceTimersByTime(1000));
    expect(window.location.search).not.toContain("sel=");
  });

  it("a second close a second after the first is still a close", async () => {
    await start();
    await open("Alpha Hill");
    vi.useFakeTimers();
    vi.spyOn(window.history, "back").mockImplementation(() => {});
    const landed = () => act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
    close();
    landed();
    act(() => void vi.advanceTimersByTime(900));
    fireEvent.click(screen.getAllByText("Beta Hill")[0]);
    const entry = window.location.search; // what the second Back would restore
    setRadius(50);
    close();
    act(() => void vi.advanceTimersByTime(200)); // past the first close's limit
    window.history.replaceState(null, "", `/${entry.replace("&sel=b", "")}`);
    landed();
    expect(screen.getByLabelText("Search radius in kilometres")).toHaveValue("50");
  });
});
