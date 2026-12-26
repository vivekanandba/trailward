import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import App from "./App";

// Leaflet needs a real browser layout engine; stub the map in jsdom so the
// rest of the app shell can be unit-tested. Real map behaviour is covered e2e.
vi.mock("./components/TrekMap", () => ({
  default: () => <div data-testid="trek-map" />,
}));

// The app fetches spatial cell files at runtime (spec 30); mock the loader
// with two curated records so the load→state flow still runs for real.
vi.mock("./lib/cells", () => ({
  loadCellsReport: async () => ({
    wanted: 1,
    missing: 0,
    treks: [
      {
        id: "skandagiri",
        name: "Skandagiri",
        lat: 13.5021,
        lng: 77.6911,
        cityId: "bangalore",
        tier: "curated",
        difficulty: "Moderate",
        sources: ["https://en.wikipedia.org/wiki/Skandagiri"],
        verified: true,
      },
      {
        id: "nandi-hills",
        name: "Nandi Hills",
        lat: 13.3702,
        lng: 77.6835,
        cityId: "bangalore",
        tier: "curated",
        difficulty: "Easy",
        sources: ["https://en.wikipedia.org/wiki/Nandi_Hills,_Karnataka"],
        verified: true,
      },
      // Close by only so the default radius holds it (spec 46).
      {
        id: "high",
        name: "High Summit",
        lat: 13.4,
        lng: 77.7,
        cityId: "bangalore",
        tier: "discovery",
        elevationM: 6081,
        estimatedDifficulty: "Easy",
        sources: [],
        verified: false,
      },
    ],
  }),
}));

beforeEach(() => {
  localStorage.clear();
});

describe("App", () => {
  it("renders the Trailward heading", () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: "Trailward" })).toBeInTheDocument();
  });

  it("shows curated Bangalore treks in the list by default", async () => {
    render(<App />);
    expect(await screen.findByText("Skandagiri")).toBeInTheDocument();
    expect(screen.getByText("Nandi Hills")).toBeInTheDocument();
  });

  it("opens the area card with a sentence about the place (spec 44 R8)", async () => {
    render(<App />);
    const sentence = await screen.findByTestId("region-sentence");
    expect(sentence.textContent).toMatch(/^\d+ peaks? around Bengaluru[,.;]/);
    expect(sentence.textContent).not.toMatch(/undefined|NaN/);
  });

  it("leaves a high summit out of Easy, and says so (spec 46 R4)", async () => {
    render(<App />);
    expect(await screen.findByText("High Summit")).toBeInTheDocument();
    expect(screen.getByText("1 not graded (3,500 m or higher)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Easy" }));
    expect(screen.getByText("Nandi Hills")).toBeInTheDocument();
    expect(screen.queryByText("High Summit")).not.toBeInTheDocument();
    expect(
      screen.getByText(/^1 summit at 3,500 m or higher, or of unknown height, left out/),
    ).toBeInTheDocument();
  });

  it("renders the filter controls and a reset action", () => {
    render(<App />);
    expect(screen.getByLabelText("Search radius in kilometres")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset" })).toBeInTheDocument();
  });
});

describe("App feedback surfaces (spec 29)", () => {
  it("the header Feedback control is a prefilled GitHub issue link", () => {
    render(<App />);
    // Scoped to the header: the site-links footer (spec 36) also offers
    // Feedback, so an unscoped role query is now ambiguous.
    const link = within(screen.getByRole("banner")).getByRole("link", { name: "Feedback" });
    const u = new URL(link.getAttribute("href")!);
    expect(u.pathname.endsWith("/issues/new")).toBe(true);
    expect(u.searchParams.get("template")).toBe("feedback.yml");
  });

  it("links to the attribution pages — a licence obligation (spec 36)", () => {
    render(<App />);
    expect(screen.getByRole("link", { name: /Sources & licences/ })).toHaveAttribute(
      "href",
      "/trailward/sources/",
    );
    expect(screen.getByRole("link", { name: "About" })).toHaveAttribute(
      "href",
      "/trailward/about/",
    );
  });
});

describe("App mobile branch (spec 33 — jsdom defaults to desktop; mock matchMedia)", () => {
  function mockMobile() {
    const mql = (matches: boolean) => ({
      matches,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal(
      "matchMedia",
      vi.fn((q: string) => mql(!q.includes("min-width: 1024px"))),
    );
  }

  it("renders the map-first layout: results sheet with a Filters button, no rail FilterBar", async () => {
    mockMobile();
    try {
      render(<App />);
      // The results sheet header + its Filters trigger exist…
      expect(await screen.findByText(/\d+ treks/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^Filters/ })).toBeInTheDocument();
      // …and the always-open FilterBar does NOT (it lives behind the button).
      expect(screen.queryByLabelText("Search treks")).not.toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
