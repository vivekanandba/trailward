import { describe, it, expect, vi, afterEach } from "vitest";
import { createEvent, render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import OriginSearch from "./OriginSearch";

// Geocoding is network I/O; when the component asks, and what it does with the
// answer, are what these tests are about.
type Place = { name: string; lat: number; lng: number; displayName: string };
const geocode = vi.hoisted(() => vi.fn<(q: string, signal?: AbortSignal) => Promise<unknown>>());
vi.mock("../lib/geocode", () => ({ geocode }));
import type { Origin } from "../lib/trek";

afterEach(() => {
  cleanup();
  geocode.mockReset();
  vi.unstubAllGlobals();
});

const origin: Origin = { id: "bangalore", name: "Bengaluru", lat: 12.97, lng: 77.59 };

function stubGeolocation(impl: Partial<Geolocation>) {
  vi.stubGlobal("navigator", { ...navigator, geolocation: impl as Geolocation });
}

describe("OriginSearch — use my location", () => {
  it("sets a 'My location' origin from a successful fix", async () => {
    stubGeolocation({
      getCurrentPosition: (success) =>
        (success as PositionCallback)({
          coords: { latitude: 15.85, longitude: 74.5 },
        } as GeolocationPosition),
    });
    const onPick = vi.fn();
    render(<OriginSearch origin={origin} onPick={onPick} />);

    fireEvent.click(screen.getByRole("button", { name: "Use my location" }));

    // The flow is async (shared locateMe promise, spec 34) — await the pick.
    await waitFor(() =>
      expect(onPick).toHaveBeenCalledWith(
        expect.objectContaining({ name: "My location", lat: 15.85, lng: 74.5 }),
      ),
    );
    expect(onPick.mock.calls[0][0].id).toMatch(/^geo:15\.85\d*,74\.5/);
  });

  it("shows an inline error when the location can't be obtained", async () => {
    stubGeolocation({
      getCurrentPosition: (_success, error) =>
        (error as PositionErrorCallback)?.({} as GeolocationPositionError),
    });
    const onPick = vi.fn();
    render(<OriginSearch origin={origin} onPick={onPick} />);

    fireEvent.click(screen.getByRole("button", { name: "Use my location" }));

    expect(onPick).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/couldn't get/i));
  });

  it("errors gracefully when geolocation is unsupported", async () => {
    vi.stubGlobal("navigator", { ...navigator, geolocation: undefined });
    render(<OriginSearch origin={origin} onPick={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Use my location" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/available/i));
  });
});

describe("OriginSearch — geocode results and keyboard navigation (spec 03)", () => {
  const place = (name: string): Place => ({ name, lat: 32, lng: 77, displayName: name });
  const RESULTS = [place("Manali, Himachal Pradesh"), place("Mandi, Himachal Pradesh")];

  function ask(value: string) {
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value } });
    fireEvent.keyDown(input, { key: "Enter" });
    return input;
  }
  async function askAndWait(value: string) {
    geocode.mockResolvedValue(RESULTS);
    const input = ask(value);
    await waitFor(() => expect(screen.getAllByRole("option").length).toBe(2));
    return input;
  }

  it("searches when asked and never while typing (Nominatim policy)", async () => {
    vi.useFakeTimers();
    try {
      render(<OriginSearch origin={origin} onPick={vi.fn()} />);
      const input = screen.getByRole("combobox");
      for (const value of ["man", "mana", "manali"]) {
        fireEvent.change(input, { target: { value } });
        await vi.advanceTimersByTimeAsync(2000);
      }
      expect(geocode).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
    geocode.mockResolvedValue(RESULTS);
    // The hint says how, and is itself pressable.
    fireEvent.click(screen.getByRole("button", { name: /press enter to search for “manali”/i }));
    await waitFor(() => expect(screen.getAllByRole("option").length).toBe(2));
    expect(geocode).toHaveBeenCalledOnce();
  });

  it("ignores a slow answer to a question that has been replaced", async () => {
    const answers: ((r: Place[]) => void)[] = [];
    geocode.mockImplementation(() => new Promise((done) => answers.push(done)));
    render(<OriginSearch origin={origin} onPick={vi.fn()} />);
    ask("manali");
    ask("mandya");
    expect(geocode.mock.calls[0][1]?.aborted).toBe(true);
    answers[1]([place("Mandya")]);
    await screen.findByRole("option", { name: /Mandya/ });
    answers[0]([place("Manali")]);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("option")).toHaveTextContent("Mandya");
  });

  it("does not reopen for an answer that arrives after the box was cleared", async () => {
    let answer: (r: Place[]) => void = () => {};
    geocode.mockImplementation(() => new Promise((done) => (answer = done)));
    render(<OriginSearch origin={origin} onPick={vi.fn()} />);
    const input = ask("manali");
    fireEvent.change(input, { target: { value: "" } });
    answer(RESULTS);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });

  it("announces the count from the same element that said it was searching", async () => {
    geocode.mockResolvedValue(RESULTS);
    render(<OriginSearch origin={origin} onPick={vi.fn()} />);
    const status = screen.getByRole("status");
    ask("manali");
    expect(status).toHaveTextContent("Searching…");
    await screen.findAllByRole("option");
    expect(status).toHaveTextContent("2 results");
    expect(status).toBeInTheDocument();
  });

  it("Enter during a search brings its closed box back, and asks only once", () => {
    geocode.mockReturnValue(new Promise(() => {}));
    render(<OriginSearch origin={origin} onPick={vi.fn()} />);
    ask("manali");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    const box = screen.getByRole("status").parentElement!;
    expect(box).toHaveClass("sr-only");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(box).not.toHaveClass("sr-only");
    expect(geocode).toHaveBeenCalledTimes(1);
  });

  it("results appearing under a resting mouse do not choose a place", async () => {
    geocode.mockResolvedValue(RESULTS);
    render(<OriginSearch origin={origin} onPick={vi.fn()} />);
    ask("manali");
    const rows = await screen.findAllByRole("option");
    const button = rows[1].querySelector("button")!;
    // jsdom has no movementX, so say what a browser would.
    const move = (movementX: number) => {
      const e = createEvent.mouseMove(button);
      Object.defineProperties(e, { movementX: { value: movementX }, movementY: { value: 0 } });
      fireEvent(button, e);
    };
    fireEvent.mouseEnter(button);
    move(0);
    expect(rows[1]).toHaveAttribute("aria-selected", "false");
    move(1);
    expect(rows[1]).toHaveAttribute("aria-selected", "true");
  });

  it("does not search on the Enter that ends an input method's word", () => {
    render(<OriginSearch origin={origin} onPick={vi.fn()} />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "manali" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(geocode).not.toHaveBeenCalled();
  });

  it("tells a failed search from a place that does not exist", async () => {
    render(<OriginSearch origin={origin} onPick={vi.fn()} />);
    geocode.mockRejectedValueOnce(new Error("Couldn't reach place search"));
    const input = ask("manali");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/couldn't reach/i));
    expect(screen.queryByText("No place found.")).toBeNull();
    // Enter again is the retry.
    geocode.mockResolvedValueOnce([]);
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("No place found."));
  });

  it("arrow keys move the highlight and Enter picks the highlighted place", async () => {
    const onPick = vi.fn();
    render(<OriginSearch origin={origin} onPick={onPick} />);
    const input = await askAndWait("man");

    fireEvent.keyDown(input, { key: "ArrowDown" }); // first
    fireEvent.keyDown(input, { key: "ArrowDown" }); // second
    fireEvent.keyDown(input, { key: "ArrowUp" }); // back to first
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Manali, Himachal Pradesh" }),
    );
    expect((input as HTMLInputElement).value).toBe("");
  });

  it("Escape closes the listbox without picking anything", async () => {
    const onPick = vi.fn();
    render(<OriginSearch origin={origin} onPick={onPick} />);
    const input = await askAndWait("man");
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(screen.queryAllByRole("option")).toHaveLength(0));
    expect(onPick).not.toHaveBeenCalled();
  });
});
