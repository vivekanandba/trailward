import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import FilterBar from "./FilterBar";
import { DEFAULT_FILTERS, type FilterState } from "../lib/filters";

// Render a controlled FilterBar; onChange captures each pushed filter state,
// mirroring how App owns the state.
function setup(initial: FilterState = DEFAULT_FILTERS, highestM?: number) {
  const onChange = vi.fn();
  const utils = render(
    <FilterBar filters={initial} onChange={onChange} resultCount={3} highestM={highestM} />,
  );
  return { onChange, ...utils };
}

// userEvent doesn't drive <input type=range> in jsdom; fire a native change.
function fireChange(el: HTMLElement, value: string) {
  fireEvent.change(el, { target: { value } });
}

describe("FilterBar search debounce (spec 33)", () => {
  it("emits the query 150 ms after typing pauses, from the LATEST filters", () => {
    vi.useFakeTimers();
    try {
      const onChange = vi.fn();
      const { rerender } = render(
        <FilterBar filters={DEFAULT_FILTERS} onChange={onChange} resultCount={3} />,
      );
      fireEvent.change(screen.getByLabelText("Search treks"), { target: { value: "betta" } });
      expect(onChange).not.toHaveBeenCalled(); // nothing until the pause
      // A checkbox toggled INSIDE the debounce window must survive the flush —
      // the delayed patch spreads from a latest-filters ref, not a stale closure.
      const withNight = { ...DEFAULT_FILTERS, nightOnly: true };
      rerender(<FilterBar filters={withNight} onChange={onChange} resultCount={3} />);
      vi.advanceTimersByTime(150);
      expect(onChange).toHaveBeenCalledWith({ ...withNight, query: "betta" });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("FilterBar", () => {
  it("toggles a type chip into filters.types", async () => {
    const user = userEvent.setup();
    const { onChange } = setup();
    await user.click(screen.getByRole("button", { name: "Fort" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ types: ["Fort"] }));
  });

  it("removes a type when its chip is toggled off", async () => {
    const user = userEvent.setup();
    const { onChange } = setup({ ...DEFAULT_FILTERS, types: ["Fort"] });
    await user.click(screen.getByRole("button", { name: "Fort" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ types: [] }));
  });

  it("moving only the minimum elevation sets no upper limit", () => {
    const { onChange } = setup(DEFAULT_FILTERS, 7791);
    fireChange(screen.getByLabelText("Minimum elevation in metres"), "500");
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ elevation: [500, Infinity] }));
  });

  it("scales the elevation sliders to the highest peak in range", () => {
    setup(DEFAULT_FILTERS, 7791);
    const max = screen.getByLabelText("Maximum elevation in metres");
    expect(max).toHaveAttribute("max", "7800");
    expect(max).toHaveValue("7800");
    expect(max).toHaveAttribute("aria-valuetext", "No upper limit");
  });

  it("the top stop of the maximum means no upper limit; below it is a limit", () => {
    const { onChange } = setup({ ...DEFAULT_FILTERS, elevation: [500, 3000] }, 7791);
    expect(screen.getByText("500–3000 m")).toBeInTheDocument();
    const max = screen.getByLabelText("Maximum elevation in metres");
    fireChange(max, "7800");
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ elevation: [500, Infinity] }),
    );
    fireChange(max, "7000");
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ elevation: [500, 7000] }));
  });

  it("the top stop is reachable from a minimum that is not on a step", () => {
    setup({ ...DEFAULT_FILTERS, elevation: [523, 1000] }, 1712);
    const max = screen.getByLabelText("Maximum elevation in metres");
    const [min, top, step] = ["min", "max", "step"].map((a) => Number(max.getAttribute(a)));
    expect(top).toBe(1750);
    expect((top - min) % step).toBe(0);
  });

  it("says a minimum with no limit in words, never as Infinity", () => {
    setup({ ...DEFAULT_FILTERS, elevation: [500, Infinity] }, 7791);
    expect(screen.getByText("500 m and up")).toBeInTheDocument();
  });

  it("a minimum above every peak here still shows where it is set", () => {
    setup({ ...DEFAULT_FILTERS, elevation: [5000, Infinity] }, 1712);
    expect(screen.getByLabelText("Minimum elevation in metres")).toHaveValue("5000");
  });

  it("clears filters.elevation when the range returns to full", () => {
    const { onChange } = setup({ ...DEFAULT_FILTERS, elevation: [500, 2000] });
    fireChange(screen.getByLabelText("Minimum elevation in metres"), "0");
    const next = onChange.mock.calls.at(-1)![0] as FilterState;
    expect(next.elevation).toBeUndefined();
  });

  it("sets trailLengthMaxKm from the trail-length slider", () => {
    const { onChange } = setup();
    fireChange(screen.getByLabelText("Maximum trail length in kilometres"), "8");
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ trailLengthMaxKm: 8 }));
  });

  it("clears trailLengthMaxKm at the slider maximum (Any)", () => {
    const { onChange } = setup({ ...DEFAULT_FILTERS, trailLengthMaxKm: 8 });
    fireChange(screen.getByLabelText("Maximum trail length in kilometres"), "30");
    const next = onChange.mock.calls.at(-1)![0] as FilterState;
    expect(next.trailLengthMaxKm).toBeUndefined();
  });

  it("sets durationMaxHrs from the duration slider", () => {
    const { onChange } = setup();
    fireChange(screen.getByLabelText("Maximum duration in hours"), "4");
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ durationMaxHrs: 4 }));
  });

  it("hides the trail-length and duration sliders when no trek carries those fields", () => {
    render(
      <FilterBar
        filters={DEFAULT_FILTERS}
        onChange={vi.fn()}
        resultCount={3}
        showTrailLength={false}
        showDuration={false}
      />,
    );
    expect(screen.queryByLabelText("Maximum trail length in kilometres")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Maximum duration in hours")).not.toBeInTheDocument();
  });

  it("cycles the permit control any → required on first click", async () => {
    const user = userEvent.setup();
    const { onChange } = setup();
    await user.click(screen.getByRole("button", { name: /permit/i }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ permitRequired: true }));
  });

  it("disables Reset at defaults and enables it once a new filter is active", () => {
    const { rerender } = setup();
    expect(screen.getByRole("button", { name: "Reset" })).toBeDisabled();
    rerender(
      <FilterBar
        filters={{ ...DEFAULT_FILTERS, types: ["Fort"] }}
        onChange={vi.fn()}
        resultCount={1}
      />,
    );
    expect(screen.getByRole("button", { name: "Reset" })).toBeEnabled();
  });

  it("resets to DEFAULT_FILTERS", async () => {
    const user = userEvent.setup();
    const { onChange } = setup({ ...DEFAULT_FILTERS, types: ["Fort"], trailLengthMaxKm: 5 });
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(onChange).toHaveBeenCalledWith(DEFAULT_FILTERS);
  });
});
