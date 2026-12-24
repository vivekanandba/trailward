import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildId, markShell, stampWorker } from "./swStamp";

const shell = (main: string, count = "1,20,696") =>
  `<html><head><script type="module" crossorigin src="/trailward/assets/${main}"></script>` +
  `<link rel="stylesheet" href="/trailward/assets/main-7aDF.css">` +
  `<script type="application/ld+json">{"description":"${count} summits"}</script></head></html>`;

describe("buildId (spec 43 §B)", () => {
  it("changes when the app's code does", () => {
    expect(buildId(shell("main-AAAA.js"))).not.toBe(buildId(shell("main-BBBB.js")));
  });

  it("does NOT change on a data-only deploy, whose shell differs only in the summit count", () => {
    expect(buildId(shell("main-AAAA.js", "1,20,701"))).toBe(buildId(shell("main-AAAA.js")));
  });

  it("does not depend on the order the tags were written in", () => {
    const a = `<i src="/trailward/assets/a.js"></i>`;
    const b = `<i src="/trailward/assets/b.js"></i>`;
    expect(buildId(a + b)).toBe(buildId(b + a + b));
  });

  it("refuses a shell with no assets rather than giving every build one id", () => {
    expect(() => buildId("<html></html>")).toThrow(/no hashed assets/);
  });
});

describe("stamping", () => {
  it("stamps the real worker, so a new build changes its bytes", () => {
    const source = readFileSync("public/sw.js", "utf8");
    const stamped = stampWorker(source, "abc123");
    expect(stamped).toContain('const BUILD = "abc123";');
    expect(stamped).not.toBe(stampWorker(source, "def456"));
  });

  it("refuses a worker with no placeholder: unstamped, no update is ever offered", () => {
    expect(() => stampWorker("const VERSION = 1;", "abc123")).toThrow(/placeholder/);
  });

  it("refuses a worker with two placeholders", () => {
    const two = 'const BUILD = "dev";\nconst BUILD = "dev";';
    expect(() => stampWorker(two, "abc123")).toThrow(/placeholder/);
  });

  it("marks the shell with the same id", () => {
    expect(markShell("<head></head>", "abc123")).toContain(
      '<meta name="trailward-build" content="abc123" />',
    );
  });

  it("refuses a shell it cannot mark", () => {
    expect(() => markShell("<html></html>", "abc123")).toThrow(/<\/head>/);
  });
});
