import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import TrekList from "./TrekList";
import type { Trek } from "../lib/trek";

const props = {
  treks: [],
  originName: "Bengaluru",
  onSelect: () => {},
  overflow: 0,
  empty: false,
  onClearFilters: () => {},
};

describe("TrekList loading state (spec 42 §E)", () => {
  it("marks the list busy while cells load, so the e2e suite can wait on state", () => {
    const { container, rerender } = render(<TrekList {...props} loading />);
    expect(container.querySelector("#results")?.getAttribute("aria-busy")).toBe("true");
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(/Loading peaks near Bengaluru/);
    // aria-busy holds back announcements INSIDE the region, so the status must
    // sit outside it or it is never read.
    expect(status.closest("[aria-busy]")).toBeNull();
    rerender(<TrekList {...props} loading={false} />);
    // The live region outlives the load, so the NEXT load is a change to an
    // existing region — the only kind most screen readers announce.
    expect(screen.getByRole("status")).toHaveTextContent("");
    // The exact attribute value resultsLoaded() waits for.
    expect(container.querySelector("#results")?.getAttribute("aria-busy")).toBe("false");
  });
});

describe("TrekList empty state (spec 44 R11)", () => {
  it("offers a button that widens the radius, as the advice says", () => {
    const onWiden = vi.fn();
    render(<TrekList {...props} loading={false} empty widenTo={200} onWiden={onWiden} />);
    fireEvent.click(screen.getByRole("button", { name: "Widen to 200 km" }));
    expect(onWiden).toHaveBeenCalledWith(200);
  });

  it("offers no widening at the largest radius", () => {
    render(<TrekList {...props} loading={false} empty />);
    expect(screen.queryByRole("button", { name: /^Widen to/ })).not.toBeInTheDocument();
  });

  it("does not claim the radius is empty when part of it failed to load", () => {
    const onRetry = vi.fn();
    render(
      <TrekList
        {...props}
        loading={false}
        empty
        missingCells={2}
        widenTo={200}
        onRetry={onRetry}
      />,
    );
    expect(screen.queryByText(/No treks match/)).not.toBeInTheDocument();
    expect(screen.getByText(/2 parts of this area could not load/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalled();
    // Widening would load MORE of what is failing; it is not offered here.
    expect(screen.queryByRole("button", { name: /^Widen to/ })).not.toBeInTheDocument();
  });
});

describe("TrekList photos (spec 06 — photo renditions)", () => {
  it("asks for a 120px rendition for the 40px thumb, in a box sized before it loads", () => {
    const trek: Trek = {
      id: "skandagiri",
      name: "Skandagiri",
      lat: 13.5,
      lng: 77.69,
      tier: "curated",
      sources: ["https://en.wikipedia.org/wiki/Skandagiri"],
      verified: true,
      image: {
        url: "https://upload.wikimedia.org/wikipedia/commons/a/a8/Skandagiri.jpg",
        attribution: "Wikimedia Commons",
      },
    };
    const { container } = render(<TrekList {...props} treks={[trek]} loading={false} />);
    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toContain("/120px-Skandagiri.jpg");
    expect(img).toHaveAttribute("width", "40");
    expect(img).toHaveAttribute("height", "40");
    expect(img).toHaveAttribute("loading", "lazy");
    // Refused: the row looks like one with no photo, and never loads the original.
    fireEvent.error(img);
    expect(container.querySelector("img")).toBeNull();
  });
});

describe("TrekList and high summits (spec 46)", () => {
  it("says how many a difficulty filter left out, even when nothing is left", () => {
    const { rerender } = render(<TrekList {...props} loading={false} empty ungradedHidden={12} />);
    expect(screen.getByText(/^12 summits at 3,500 m or higher left out/)).toBeInTheDocument();
    rerender(<TrekList {...props} loading={false} empty ungradedHidden={0} />);
    expect(screen.queryByText(/left out/)).not.toBeInTheDocument();
  });

  it("names the reason in the row instead of a grade", () => {
    const high = {
      id: "h",
      name: "High",
      lat: 34,
      lng: 77,
      tier: "discovery" as const,
      elevationM: 6081,
      estimatedDifficulty: "Easy" as const,
      sources: [],
      verified: false,
      cityId: "bangalore",
    };
    render(<TrekList {...props} loading={false} treks={[high]} />);
    expect(screen.getByText(/Not graded: high altitude/)).toBeInTheDocument();
    expect(screen.queryByText(/Easy/)).not.toBeInTheDocument();
  });
});
