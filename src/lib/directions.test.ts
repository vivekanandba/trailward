import { describe, it, expect } from "vitest";
import { directionsNote, googleMapsDirectionsUrl, googleMapsPointUrl } from "./directions";
import type { Trek } from "./trek";

const trek: Trek = {
  id: "skandagiri",
  name: "Skandagiri",
  lat: 13.5021,
  lng: 77.6911,
  cityId: "bangalore",
  tier: "curated",
  sources: ["https://x"],
  verified: true,
};

describe("googleMapsDirectionsUrl", () => {
  it("routes to the trek from the device's LIVE position — origin omitted (spec 34)", () => {
    const url = googleMapsDirectionsUrl(trek);
    const parsed = new URL(url);
    expect(parsed.hostname).toContain("google.com");
    // No origin param: Maps starts from wherever the user actually is, never
    // from a stale search origin.
    expect(parsed.searchParams.get("origin")).toBeNull();
    expect(parsed.searchParams.get("destination")).toBe("13.5021,77.6911");
  });
});

describe("directions go to the starting point when one is known (spec 48)", () => {
  const withStart: Trek = {
    ...trek,
    trailhead: { lat: 13.42408, lng: 77.69168, source: "https://www.openstreetmap.org/node/1" },
  };

  it("routes to the trailhead, not the summit", () => {
    const to = new URL(googleMapsDirectionsUrl(withStart)).searchParams.get("destination");
    expect(to).toBe("13.42408,77.69168");
  });

  it("says which of the two the link goes to", () => {
    expect(directionsNote(withStart)).toBe("Directions go to the mapped parking.");
    expect(directionsNote(trek)).toBe(
      "Directions go to the hill itself: no starting point is recorded.",
    );
  });

  it("links any point on the map by its coordinates", () => {
    const url = new URL(googleMapsPointUrl({ lat: 13.1, lng: 77.2 }));
    expect(url.pathname).toBe("/maps/search/");
    expect(url.searchParams.get("query")).toBe("13.1,77.2");
  });
});
