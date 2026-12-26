import { describe, it, expect } from "vitest";
import { WIKIMEDIA_WIDTHS, photoSrcSet, photoUrl } from "./photo";

// URLs are copied from the dataset (treks.json and the cells, 2026-12-24). Each
// rendition below was answered 200 by a HEAD request the same day.
const UP = "https://upload.wikimedia.org/wikipedia";
const TH = "https://thumb.wikimedia.org/wikipedia";

describe("photoUrl (spec 06 — photo renditions)", () => {
  it("turns an original into a rendition and drops the API's tracking query", () => {
    expect(
      photoUrl(
        `${UP}/commons/a/a8/Skandagiri.jpg?utm_source=en.wikipedia.org&utm_campaign=api&utm_content=thumbnail_unscaled`,
        120,
      ),
    ).toBe(`${UP}/commons/thumb/a/a8/Skandagiri.jpg/120px-Skandagiri.jpg`);
  });

  it("resizes a URL that is already a thumbnail, on either host", () => {
    expect(photoUrl(`${UP}/commons/thumb/5/5e/Antharagange.JPG/3840px-Antharagange.JPG`, 960)).toBe(
      `${UP}/commons/thumb/5/5e/Antharagange.JPG/960px-Antharagange.JPG`,
    );
    expect(
      photoUrl(
        `${TH}/commons/thumb/a/a3/Hill_%2826206437723%29.jpg/960px-Hill_%2826206437723%29.jpg?utm_source=commons.wikimedia.org`,
        250,
      ),
    ).toBe(`${TH}/commons/thumb/a/a3/Hill_%2826206437723%29.jpg/250px-Hill_%2826206437723%29.jpg`);
  });

  it("keeps percent-encoding, and the wiki a local upload belongs to", () => {
    expect(photoUrl(`${UP}/commons/2/28/Vandaravu_tower%2Bsigns.jpg`, 120)).toBe(
      `${UP}/commons/thumb/2/28/Vandaravu_tower%2Bsigns.jpg/120px-Vandaravu_tower%2Bsigns.jpg`,
    );
    expect(photoUrl(`${UP}/en/f/fc/Jamalabad_Rock%28Gadaikallu%29.jpg`, 120)).toBe(
      `${UP}/en/thumb/f/fc/Jamalabad_Rock%28Gadaikallu%29.jpg/120px-Jamalabad_Rock%28Gadaikallu%29.jpg`,
    );
  });

  it("asks Special:FilePath for a width, over https", () => {
    expect(
      photoUrl("http://commons.wikimedia.org/wiki/Special:FilePath/Nanda%20Kot.jpg", 960),
    ).toBe("https://commons.wikimedia.org/wiki/Special:FilePath/Nanda%20Kot.jpg?width=960");
  });

  it("names the raster Wikimedia makes from an SVG or a TIFF", () => {
    expect(photoUrl(`${UP}/commons/0/02/SVG_logo.svg`, 120)).toBe(
      `${UP}/commons/thumb/0/02/SVG_logo.svg/120px-SVG_logo.svg.png`,
    );
    expect(photoUrl(`${UP}/commons/1/12/Hill.tif`, 120)).toBe(
      `${UP}/commons/thumb/1/12/Hill.tif/lossy-page1-120px-Hill.tif.jpg`,
    );
    expect(photoUrl(`${UP}/commons/thumb/1/12/Hill.tif/lossy-page1-960px-Hill.tif.jpg`, 250)).toBe(
      `${UP}/commons/thumb/1/12/Hill.tif/lossy-page1-250px-Hill.tif.jpg`,
    );
  });

  it("only ever asks for a width Wikimedia permits, rounding up", () => {
    // 100px and 800px were refused: 400 "Use thumbnail sizes listed on w.wiki/GHai".
    const url = `${UP}/commons/a/a8/Skandagiri.jpg`;
    expect(photoUrl(url, 100)).toContain("/120px-");
    expect(photoUrl(url, 800)).toContain("/960px-");
    expect(photoUrl(url, 9999)).toContain("/3840px-");
    for (let w = 1; w < 4000; w += 37) {
      const asked = Number(/\/(\d+)px-/.exec(photoUrl(url, w))![1]);
      expect(WIKIMEDIA_WIDTHS).toContain(asked);
    }
  });

  it("holds exactly the list Wikimedia publishes", () => {
    // mediawiki.org/wiki/Common_thumbnail_sizes, read 2026-12-24.
    expect([...WIKIMEDIA_WIDTHS]).toEqual([20, 40, 60, 120, 250, 330, 500, 960, 1280, 1920, 3840]);
  });

  it("leaves every other URL exactly as it was", () => {
    for (const url of [
      "https://inaturalist-open-data.s3.amazonaws.com/photos/1/square.jpg",
      "https://upload.wikimedia.org.evil.example/wikipedia/commons/a/a8/X.jpg",
      "https://upload.wikimedia.org/broken.jpg",
      `${UP}/commons/a/a8/Report.pdf`,
      `${UP}/commons/thumb/a/a8/X.jpg/odd-name.jpg`,
      `${UP}/commons/thumb/a/a8/X.jpg`,
      `${UP}/commons/a/a8/X.jpg/960px-X.jpg`,
      `${UP}/commons/archive/a/a8/20200101000000%21X.jpg`,
      "https://commons.wikimedia.org/wiki/File:X.jpg",
      "/local.jpg",
      "",
    ]) {
      expect(photoUrl(url, 120)).toBe(url);
    }
  });
});

describe("photoSrcSet", () => {
  it("offers each width with its descriptor", () => {
    expect(photoSrcSet(`${UP}/commons/a/a8/Skandagiri.jpg`, [500, 960])).toBe(
      `${UP}/commons/thumb/a/a8/Skandagiri.jpg/500px-Skandagiri.jpg 500w, ` +
        `${UP}/commons/thumb/a/a8/Skandagiri.jpg/960px-Skandagiri.jpg 960w`,
    );
  });

  it("offers nothing when the URL has no renditions", () => {
    expect(photoSrcSet("https://example.org/a.jpg", [500, 960])).toBeUndefined();
  });
});
