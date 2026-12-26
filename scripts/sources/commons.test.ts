import { describe, it, expect } from "vitest";
import { parseCommonsFiles, parseCommonsImages, parseCommonsImageInfo } from "./commons";
import replies from "../../src/lib/__fixtures__/commons-nearby.json";

describe("parseCommonsFiles", () => {
  it("keeps File: titles from a geosearch response", () => {
    expect(
      parseCommonsFiles({
        query: {
          geosearch: [{ title: "File:A.jpg" }, { title: "Category:X" }, { title: "File:B.jpg" }],
        },
      }),
    ).toEqual(["File:A.jpg", "File:B.jpg"]);
  });
});

describe("parseCommonsImages (multi-title imageinfo)", () => {
  const info = {
    query: {
      pages: {
        "1": {
          title: "File:A.jpg",
          imageinfo: [
            {
              mime: "image/jpeg",
              thumburl: "https://upload.wikimedia.org/a/thumb.jpg",
              descriptionurl: "https://commons.wikimedia.org/wiki/File:A.jpg",
              extmetadata: {
                Artist: { value: "<a>Jane</a>" },
                LicenseShortName: { value: "CC BY-SA 4.0" },
              },
            },
          ],
        },
        "2": {
          title: "File:B.jpg",
          imageinfo: [{ mime: "image/jpeg", url: "https://upload.wikimedia.org/b.jpg" }],
        },
      },
    },
  };

  it("returns one TrekImage per page, with a plain-text credit", () => {
    const imgs = parseCommonsImages(info);
    expect(imgs).toHaveLength(2);
    expect(imgs[0].url).toContain("thumb.jpg");
    expect(imgs[0].attribution).toContain("Jane");
    expect(imgs[0].attribution).toContain("CC BY-SA 4.0");
    expect(imgs[0].attribution).toContain("commons.wikimedia.org/wiki/File:A.jpg");
  });

  it("bakes the author's name but not their email address (spec 31)", () => {
    const page = structuredClone(info.query.pages["1"]);
    page.imageinfo[0].extmetadata!.Artist.value = "<b>Jane</b> (jane@example.org)";
    const [img] = parseCommonsImages({ query: { pages: { "1": page } } });
    expect(img.attribution).toMatch(/^Jane, CC BY-SA 4\.0 — Wikimedia Commons https:/);
  });

  it("puts the nearest first, in geosearch order, not page-id order", () => {
    const imgs = parseCommonsImages(info, ["File:B.jpg", "File:A.jpg"]);
    expect(imgs.map((i) => i.url)).toEqual([
      "https://upload.wikimedia.org/b.jpg",
      "https://upload.wikimedia.org/a/thumb.jpg",
    ]);
  });

  it("bakes no maps and no views from orbit (recorded replies)", () => {
    const hampi = parseCommonsImages(replies.hampi.reply);
    expect(hampi).toHaveLength(1);
    expect(hampi[0].attribution).toContain("Hemakuta");
    expect(parseCommonsImages(replies.orbit.reply)).toEqual([]);
  });

  it("credits the author without the place template (recorded reply)", () => {
    const [img] = parseCommonsImages(replies.savandurga.reply);
    expect(img.attribution).toMatch(/^Firos AK, CC BY 4\.0 — Wikimedia Commons https:/);
  });

  it("parseCommonsImageInfo returns the first image", () => {
    expect(parseCommonsImageInfo(info)?.url).toContain("thumb.jpg");
    expect(parseCommonsImages({})).toEqual([]);
  });
});
