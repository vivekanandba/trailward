import { describe, it, expect } from "vitest";
import { esc, renderTrekPage, unescapeHtml } from "./trekPage";
import { parseTrekPage } from "./deploycheck";
import type { Trek } from "../../src/lib/trek";

const full: Trek = {
  id: "skandagiri",
  name: "Skandagiri",
  lat: 13.5021,
  lng: 77.6911,
  tier: "curated",
  elevationM: 1350,
  difficulty: "Moderate",
  type: ["Hill", "Fort"],
  bestSeason: "Oct–Feb",
  nightTrek: true,
  highlights: "Famous pre-dawn trek to catch a sunrise above the clouds.",
  nearestTown: "Chikkaballapur",
  landCover: "Forest",
  reliefM: 318,
  meanSlopeDeg: 13.4,
  image: {
    url: "https://upload.wikimedia.org/wikipedia/commons/a/a8/Skandagiri.jpg",
    attribution: "Wikimedia Commons",
  },
  sources: ["https://en.wikipedia.org/wiki/Skandagiri"],
  verified: true,
};

const html = () => renderTrekPage(full, "skandagiri");

describe("renderTrekPage (spec 35 — readable without JavaScript)", () => {
  it("puts the trek name in the title and a real h1, not injected by JS", () => {
    const out = html();
    expect(out).toContain("<title>Skandagiri");
    expect(out).toMatch(/<h1[^>]*>\s*Skandagiri/);
    expect(out).not.toContain('<script type="module"');
  });

  it("renders the facts the record carries", () => {
    const out = html();
    for (const fact of ["1350", "Moderate", "Oct–Feb", "Chikkaballapur", "Forest", "318"]) {
      expect(out).toContain(fact);
    }
  });

  it("links into the live map using the deep-link contract (spec 30/33)", () => {
    expect(html()).toContain('href="/trailward/?sel=skandagiri"');
  });

  it("carries an absolute canonical and og:url that agree", () => {
    const out = html();
    const canonical = /<link rel="canonical" href="([^"]+)"/.exec(out)![1];
    const ogUrl = /<meta property="og:url" content="([^"]+)"/.exec(out)![1];
    expect(canonical).toBe("https://vivekanandba.github.io/trailward/t/skandagiri/");
    expect(ogUrl).toBe(canonical);
    expect(canonical).not.toContain("/trailward/trailward/");
  });

  it("embeds TouristAttraction JSON-LD with real coordinates", () => {
    const ld = JSON.parse(
      /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html())![1],
    ) as Record<string, never>;
    expect(ld["@type"]).toBe("TouristAttraction");
    expect((ld.geo as unknown as Record<string, number>).latitude).toBe(13.5021);
  });

  it("serves renditions, reserves their space, and falls back to the original (spec 06)", () => {
    const out = html();
    const tag = /<img [^>]+>/.exec(out)![0];
    const thumb = "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a8/Skandagiri.jpg/";
    expect(tag).toContain(` src="${thumb}960px-Skandagiri.jpg"`);
    expect(tag).toContain(`${thumb}500px-Skandagiri.jpg 500w`);
    expect(tag).toContain('loading="lazy"');
    expect(tag).toContain(`data-original="${full.image!.url}"`);
    // The handler is a constant: no record's text ever reaches script.
    expect(tag).toContain("this.src=this.dataset.original");
    expect(out).toMatch(/figure img\{aspect-ratio:auto 4\/3\}/);
  });

  it("escapes the photo URL wherever it is written", () => {
    const url = 'https://upload.wikimedia.org/wikipedia/commons/a/a8/A"onload="x.jpg';
    const out = renderTrekPage({ ...full, image: { url, attribution: "X" } }, "skandagiri");
    const tag = /<img [^>]+>/.exec(out)![0];
    expect(tag).toContain('data-original="https://');
    expect(tag).toContain("A&quot;onload=&quot;x.jpg");
    expect(tag).not.toContain('"onload=');
  });

  it("offers no srcset for a photo that has no rendition", () => {
    const out = renderTrekPage(
      { ...full, image: { url: "https://example.org/a.jpg", attribution: "X" } },
      "skandagiri",
    );
    const tag = /<img [^>]+>/.exec(out)![0];
    expect(tag).toContain('src="https://example.org/a.jpg"');
    expect(tag).not.toMatch(/srcset="|data-original/);
  });

  it("shows the photo WITH its required attribution, never bare", () => {
    const out = html();
    expect(out).toContain("Skandagiri.jpg");
    expect(out).toContain("Wikimedia Commons");
  });

  it("escapes HTML in user-facing strings — a name is untrusted input", () => {
    const evil: Trek = { ...full, name: 'Hill <img src=x onerror="alert(1)">' };
    const out = renderTrekPage(evil, "evil");
    expect(out).not.toContain("<img src=x");
    expect(out).toContain("&lt;img");
  });

  it("omits sections for facts the record lacks, never printing undefined", () => {
    const bare: Trek = {
      id: "gn-1",
      name: "Bare Hill",
      lat: 12,
      lng: 77,
      tier: "discovery",
      sources: [],
      verified: false,
    };
    const out = renderTrekPage(bare, "bare-hill");
    expect(out).not.toMatch(/undefined|NaN|\[object/);
    expect(out).toContain("Bare Hill");
  });

  it("is valid-ish HTML: doctype, lang, viewport, single h1", () => {
    const out = html();
    expect(out.startsWith("<!doctype html>")).toBe(true);
    expect(out).toContain('<html lang="en">');
    expect(out).toContain("viewport");
    expect((out.match(/<h1/g) ?? []).length).toBe(1);
  });
});

describe("renderTrekPage structured data (spec 44 R1)", () => {
  it("advertises the url the page actually lives at when slug and id differ", () => {
    const generated: Trek = { ...full, id: "gn-11022928", name: "Abapuri Hill", tier: "discovery" };
    const page = parseTrekPage(renderTrekPage(generated, "abapuri-hill"));
    expect(page.canonical).toMatch(/\/t\/abapuri-hill\/$/);
    expect(page.jsonLdUrl).toBe(page.canonical);
  });
});

describe("esc / unescapeHtml (spec 44 R1)", () => {
  it("round-trip every character esc rewrites, and leave the rest alone", () => {
    const raw = `a&b<c>d"e'f — Abāpuri %20`;
    expect(esc(raw)).not.toBe(raw);
    expect(unescapeHtml(esc(raw))).toBe(raw);
  });
});

describe("renderTrekPage prints as a field card (spec 44 R5)", () => {
  it("gives the coordinates in degrees-minutes-seconds as well as decimal", () => {
    expect(html()).toContain("13°30′08″N 77°41′28″E");
  });

  it("writes the directions URL out in a print-only line, so paper carries it", () => {
    const h = html();
    expect(h).toMatch(
      /<p class="print-only">Directions: https:\/\/www\.google\.com\/maps\/dir\/\?api=1&amp;destination=13\.5021%2C77\.6911<\/p>/,
    );
  });

  it("says how current its data is, not when it was printed: the page runs no script", () => {
    expect(renderTrekPage(full, "skandagiri", "2026-10-31")).toContain(
      '<p class="print-only">Data as of 2026-10-31.</p>',
    );
    expect(renderTrekPage(full, "skandagiri")).not.toContain("Data as of");
  });

  it("hides the screen-only chrome in print and shows the print-only lines", () => {
    const style = html().match(/<style>([\s\S]*?)<\/style>/)![1];
    expect(style).toMatch(/\.print-only\{display:none\}/);
    expect(style).toMatch(/@media print\{[\s\S]*?\.cta-row,\.back\{display:none\}/);
    expect(style).toMatch(/@media print\{[\s\S]*\.print-only\{display:block\}/);
  });
});
