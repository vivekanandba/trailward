import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { ORIGIN_STORAGE_KEY } from "./lib/origin";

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
    expect(screen.getByText(/^1 summit at 3,500 m or higher left out/)).toBeInTheDocument();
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

describe("choosing a peak in the palette (spec 38)", () => {
  const HOME = { id: "pune", name: "Pune", lat: 18.52, lng: 73.86 };

  async function choose(name: string) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (!String(url).includes("search-index")) throw new Error("offline");
        return {
          ok: true,
          json: async () => [
            { id: "nandi-hills", name: "Nandi Hills", lat: 13.3702, lng: 77.6835 },
            { id: "skandagiri", name: "Skandagiri", lat: 13.5021, lng: 77.6911 },
          ],
        };
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Search any summit in India" }));
    const palette = screen.getByRole("dialog", { name: "Search summits" });
    fireEvent.change(within(palette).getByRole("combobox"), { target: { value: name } });
    fireEvent.click(await within(palette).findByText(name));
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/");
  });

  it("looks at the peak without replacing the saved home", async () => {
    localStorage.setItem(ORIGIN_STORAGE_KEY, JSON.stringify(HOME));
    render(<App />);
    await screen.findByText("Pune", { selector: "button" });
    await choose("Nandi Hills");
    // The view moved there…
    await waitFor(() => expect(window.location.search).toContain("sel=nandi-hills"));
    expect(window.location.search).toContain("on=Nandi+Hills");
    // …and the next visit still starts from home.
    expect(JSON.parse(localStorage.getItem(ORIGIN_STORAGE_KEY)!)).toEqual(HOME);
  });

  it("still saves a place chosen as the origin", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Pune" }));
    expect(JSON.parse(localStorage.getItem(ORIGIN_STORAGE_KEY)!).name).toBe("Pune");
  });

  it("opens a peak the filters hide, says so, and offers to clear them", async () => {
    window.history.replaceState(null, "", "/?d=Moderate");
    render(<App />);
    await screen.findByText("Skandagiri");
    expect(screen.queryByText("Nandi Hills")).toBeNull(); // Easy, so filtered out
    await choose("Nandi Hills");
    const detail = await screen.findByRole("dialog", { name: "Nandi Hills" });
    expect(detail).toHaveTextContent(/your filters hide this peak/i);
    fireEvent.click(within(detail).getByRole("button", { name: "Clear filters" }));
    expect(await screen.findByRole("dialog", { name: "Nandi Hills" })).not.toHaveTextContent(
      /your filters hide/i,
    );
    expect(window.location.search).not.toContain("d=Moderate");
  });

  // The button must reveal the peak, so the exception ends when the view moves.
  it("stops holding a peak open once you have looked somewhere else", async () => {
    render(<App />);
    await choose("Nandi Hills");
    await screen.findByRole("dialog", { name: "Nandi Hills" });
    fireEvent.click(screen.getByRole("button", { name: "Bengaluru" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Nandi Hills/ }));
    await screen.findByRole("dialog", { name: "Nandi Hills" });
    fireEvent.change(screen.getByLabelText("Search radius in kilometres"), {
      target: { value: "10" },
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Nandi Hills" })).toBeNull());
    expect(screen.queryByText(/your filters hide/i)).toBeNull();
  });

  it("says nothing about filters when the peak is in the list", async () => {
    render(<App />);
    await choose("Skandagiri");
    const detail = await screen.findByRole("dialog", { name: "Skandagiri" });
    expect(detail).not.toHaveTextContent(/your filters hide/i);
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
