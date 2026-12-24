// Google Maps directions link to a trek (spec 06/34). The origin is
// deliberately OMITTED: Maps then routes from the device's live position —
// you navigate from where you ARE, not from the possibly-stale search origin
// (browsing Himachal from a Bengaluru search must not route 2,400 km).
import type { Trek } from "./trek";

/** You drive to the parking, not the summit (spec 48); the hill is the fallback. */
export function googleMapsDirectionsUrl(trek: Trek): string {
  const to = trek.trailhead ?? trek;
  const params = new URLSearchParams({
    api: "1",
    destination: `${to.lat},${to.lng}`,
  });
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/** Which of the two points the directions link goes to, in words. */
export function directionsNote(trek: Trek): string {
  return trek.trailhead
    ? "Directions go to the mapped parking."
    : "Directions go to the hill itself: no starting point is recorded.";
}

/** Shown wherever a hill's exact top is not known (spec 48). */
export const SUMMIT_UNKNOWN_NOTE =
  "The exact summit is not known, so this point is approximate and has no terrain figures.";

/** One point on Google Maps. */
export function googleMapsPointUrl(p: { lat: number; lng: number }): string {
  return `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
}
