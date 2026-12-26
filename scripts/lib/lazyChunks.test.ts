import { describe, it, expect } from "vitest";
import { nameOnDemandFiles, onDemandFiles, type BuiltFile } from "./lazyChunks";
import { initialAssets } from "../check-size";

const bundle: Record<string, BuiltFile> = {
  "assets/main-a.js": {
    type: "chunk",
    imports: ["assets/vendor-b.js"],
    dynamicImports: ["assets/Panel-c.js"],
  },
  "assets/vendor-b.js": { type: "chunk" },
  "assets/Panel-c.js": {
    type: "chunk",
    // Back to the entry, as Rollup does for shared modules; and on to its own.
    imports: ["assets/main-a.js", "assets/shared-d.js"],
    dynamicImports: ["assets/Deep-e.js"],
    viteMetadata: { importedCss: new Set(["assets/panel-f.css"]), importedAssets: new Set() },
  },
  "assets/shared-d.js": { type: "chunk" },
  "assets/Deep-e.js": { type: "chunk" },
  "assets/panel-f.css": { type: "asset" },
  "assets/notFound-g.js": { type: "chunk" },
};

describe("onDemandFiles (spec 43 §A)", () => {
  it("finds what only import() reaches, its own imports and CSS included", () => {
    expect(onDemandFiles(bundle, "assets/main-a.js")).toEqual([
      "assets/Deep-e.js",
      "assets/Panel-c.js",
      "assets/panel-f.css",
      "assets/shared-d.js",
    ]);
  });
});

describe("nameOnDemandFiles", () => {
  const shell = '<head>\n    <script src="/trailward/assets/main-a.js"></script>\n  </head>';

  it("names each file where the service worker's scan finds it", () => {
    const html = nameOnDemandFiles(shell, ["assets/x.js", "assets/y.js"], "/trailward/");
    // The worker's own expression (public/sw.js).
    expect(html.match(/\/trailward\/assets\/[^"' )]+/g)).toEqual([
      "/trailward/assets/main-a.js",
      "/trailward/assets/x.js",
      "/trailward/assets/y.js",
    ]);
  });

  it("does not make them part of the first paint the size budget measures", () => {
    const html = nameOnDemandFiles(shell, ["assets/x.js"], "/trailward/");
    expect(initialAssets(html)).toEqual(["main-a.js"]);
  });

  it("leaves the shell alone when nothing is on demand", () => {
    expect(nameOnDemandFiles(shell, [], "/trailward/")).toBe(shell);
  });

  it("refuses a shell it cannot name them in", () => {
    expect(() => nameOnDemandFiles("<p>", ["assets/x.js"], "/trailward/")).toThrow(/<\/head>/);
  });
});
