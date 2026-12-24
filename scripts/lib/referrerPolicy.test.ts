import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderContentPage } from "./contentPage";
import { renderTrekPage } from "./trekPage";
import type { Trek } from "../../src/lib/trek";

// Spec 09: GitHub Pages cannot send headers, so each page states its own
// referrer policy (CON-SEC-004). Not `no-referrer`: the OpenStreetMap services
// the map uses ask callers to identify themselves, and the origin does that.
const file = (name: string) => readFileSync(resolve(__dirname, "../..", name), "utf8");
const trek = {
  id: "a",
  name: "A",
  coords: { lat: 13, lng: 77 },
  sources: ["https://example.org/a"],
} as unknown as Trek;

describe("referrer policy (spec 09)", () => {
  it.each([
    ["the app", () => file("index.html")],
    ["the 404 page", () => file("404.html")],
    ["a trek page", () => renderTrekPage(trek, "a")],
    ["a content page", () => renderContentPage({ title: "T", description: "D" }, "", "s", [])],
  ])("%s sends only the origin to other sites", (_, html) => {
    const head = html().split("</head>")[0];
    expect(head.match(/<meta name="referrer"[^>]*>/g)).toEqual([
      '<meta name="referrer" content="strict-origin-when-cross-origin" />',
    ]);
    // It must precede anything it governs.
    expect(head.indexOf('name="referrer"')).toBeLessThan(head.search(/<(link|script|style)/));
  });
});
