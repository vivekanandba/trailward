import { describe, it, expect } from "vitest";
import {
  authorText,
  commonsPhotoUrl,
  isPhoto,
  NEARBY_PHOTO_M,
  parseNearbyPhoto,
  wikiError,
} from "./commons";
// Real replies, with where and when each was fetched (CON-COV-003).
import replies from "./__fixtures__/commons-nearby.json";

const NANDI = { lat: 13.37, lng: 77.68 };

describe("commonsPhotoUrl", () => {
  it("asks for files (namespace 6) with what the caption and the choice need", () => {
    const p = new URL(commonsPhotoUrl(NANDI.lat, NANDI.lng)).searchParams;
    // Without this geosearch looks only at gallery pages and always finds none.
    expect(p.get("ggsnamespace")).toBe("6");
    expect(p.get("ggsradius")).toBe(String(NEARBY_PHOTO_M));
    expect(p.get("prop")).toBe("imageinfo|coordinates");
    // The default is 10 coordinates a reply, which would hide half the files.
    expect(p.get("colimit")).toBe(p.get("ggslimit"));
    expect(p.get("iiprop")).toContain("mime");
  });

  it("is the request the recorded replies answer", () => {
    const sorted = (u: string) => [...new URL(u).searchParams].map(String).sort();
    expect(sorted(commonsPhotoUrl(NANDI.lat, NANDI.lng))).toEqual(sorted(replies.nandi.url));
  });
});

describe("parseNearbyPhoto (recorded replies)", () => {
  it("picks the nearest by coordinates, not the reply's order or its index", () => {
    // Standing 20 m from where this file is tagged; it has index 14 of 20.
    const img = parseNearbyPhoto(replies.nandi.reply, 13.3698, 77.6822);
    expect(img?.attribution).toContain("Nandi at Nandi Hills-1");
  });

  it("says it is nearby, how far, and credits title, author, licence and file page", () => {
    const img = parseNearbyPhoto(replies.nandi.reply, 13.3678, 77.6822)!;
    expect(img.attribution).toMatch(
      /^Nearby photo, not necessarily of this summit\. Geotagged about 90 m away: “Sunset at nandi hills Bangalore” by .+, CC BY-SA 3\.0 — Wikimedia Commons https:\/\/commons\.wikimedia\.org\/wiki\/File:Sunset/,
    );
    expect(img.attribution).not.toMatch(/[<>]/);
    expect(img.url).toMatch(/^https:\/\//);
  });

  it("does not claim a distance finer than a geotag supports", () => {
    expect(parseNearbyPhoto(replies.nandi.reply, 13.37, 77.68)?.attribution).toContain(
      "Geotagged within 50 m:",
    );
  });

  it("passes over a map that is a JPEG, even when it is the nearest file", () => {
    const pages = Object.values(replies.hampi.reply.query.pages);
    const map = pages.find((p) => p.title.includes("map"))!.coordinates[0];
    const img = parseNearbyPhoto(replies.hampi.reply, map.lat, map.lon);
    expect(img?.attribution ?? "none in reach").not.toContain("Hampi map");
  });

  it("does not offer astronaut photographs, geotagged by the ground below", () => {
    expect(Object.keys(replies.orbit.reply.query.pages).length).toBeGreaterThan(0);
    expect(parseNearbyPhoto(replies.orbit.reply, 24.49651, 80.79375)).toBeUndefined();
  });

  it("finds none in an empty reply, and none beyond the distance limit", () => {
    expect(parseNearbyPhoto(replies.empty.reply, 27, 70.5)).toBeUndefined();
    expect(parseNearbyPhoto(replies.nandi.reply, 13.39, 77.68)).toBeUndefined();
  });

  it("drops a file with no coordinates or no licence rather than guess either", () => {
    const [id, page] = Object.entries(replies.nandi.reply.query.pages)[0];
    const only = (p: object) => ({ query: { pages: { [id]: p } } });
    expect(parseNearbyPhoto(only(page), 13.37, 77.68)).toBeDefined();
    expect(
      parseNearbyPhoto(only({ ...page, coordinates: undefined }), 13.37, 77.68),
    ).toBeUndefined();
    const info = { ...page.imageinfo[0], extmetadata: {} };
    expect(parseNearbyPhoto(only({ ...page, imageinfo: [info] }), 13.37, 77.68)).toBeUndefined();
  });
});

describe("authorText: only the author, or where to find them", () => {
  const page = Object.values(replies.savandurga.reply.query.pages)[0];
  const raw = page.imageinfo[0].extmetadata.Artist.value;
  const by = (value?: string) =>
    authorText({ imageinfo: [{ extmetadata: { Artist: { value } } }] });

  it("drops the place template some imports leave in the author field (recorded)", () => {
    expect(raw).toContain("Depicted place:");
    expect(authorText(page)).toBe("Firos AK");
    const at = page.coordinates[0];
    expect(parseNearbyPhoto(replies.savandurga.reply, at.lat, at.lon)?.attribution).toContain(
      "10446427” by Firos AK, CC",
    );
  });

  it("points to the file page when it cannot tell what is the author", () => {
    // Anything after the place, or no paragraph before it, might be a credit.
    expect(by(`${raw} Photo: A. Person`)).toBe("the author named on the file page");
    expect(by(raw.replace("</p>", ""))).toBe("the author named on the file page");
    expect(by(raw.replace("Firos AK", ""))).toBe("the author named on the file page");
    expect(by("<p>A. Person</p> Depicted place: A Hill")).toBe("the author named on the file page");
    expect(by("Please credit me. ".repeat(20))).toBe("the author named on the file page");
  });

  it("drops an email address, and never credits one alone (spec 31)", () => {
    expect(by('<a href="//x">A. Person</a> (a.person@example.org)')).toBe("A. Person");
    expect(by("a.person@example.org")).toBe("the author named on the file page");
  });

  it("leaves every other credit exactly as it is", () => {
    const long = "Earth Science and Remote Sensing Unit, NASA Johnson Space Center";
    expect(by(`<a href="//x">${long}</a>`)).toBe(long);
    expect(by("<p>A &amp; B</p> (C)")).toBe("A & B (C)");
    expect(by(undefined)).toBe("");
  });
});

describe("isPhoto", () => {
  it("keeps photographs and drops drawings, documents, audio and views from orbit", () => {
    expect(isPhoto("File:Hill.jpg", "image/jpeg", "Hills of Karnataka|Pages with maps")).toBe(true);
    expect(isPhoto("File:Mapusa hill.jpg", "image/jpeg")).toBe(true);
    for (const mime of ["image/svg+xml", "image/png", "image/tiff", "image/gif", "audio/ogg"]) {
      expect(isPhoto("File:Hill", mime), mime).toBe(false);
    }
    expect(isPhoto("File:Report.pdf", "application/pdf")).toBe(false);
    expect(isPhoto("File:Hill.jpg", undefined)).toBe(false);
    expect(isPhoto("File:Map of Hampi.jpg", "image/jpeg")).toBe(false);
    expect(isPhoto("File:Scan 3.jpg", "image/jpeg", "Old maps of Mysore")).toBe(false);
    expect(isPhoto("File:ISS042-E-111769 - View of Earth.jpg", "image/jpeg")).toBe(false);
    expect(isPhoto("File:x.jpg", "image/jpeg", "Taken with Nikon D4|PD NASA")).toBe(false);
  });
});

describe("wikiError", () => {
  it("reads the error MediaWiki sends with HTTP 200", () => {
    expect(wikiError(replies.busy.reply)).toEqual({
      code: "cirrussearch-too-busy-error",
      busy: true,
    });
    expect(wikiError({ error: { code: "badvalue" } })).toEqual({ code: "badvalue", busy: false });
    expect(wikiError(replies.empty.reply)).toBeUndefined();
    expect(wikiError(null)).toBeUndefined();
  });
});
