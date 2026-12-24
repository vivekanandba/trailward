// @vitest-environment node
// jsdom's TextEncoder does not satisfy an invariant esbuild asserts on load,
// and importing the vite config pulls esbuild in. This file needs no DOM.
import { describe, it, expect } from "vitest";
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import config from "../../vite.config";

/**
 * A coverage number that counts the test files is not a coverage number.
 *
 * Vitest 2 REPLACED `coverage.exclude` rather than merging it, so writing the
 * array bare silently dropped the default exclusion for `*.test.ts` files. The test
 * files are ~100% covered by construction, which inflated every figure in this
 * repo by about ten points — global read 84.97% when it was 74.48%. It was
 * caught in review, not by any gate, so this is the gate (CON-PROC-003).
 *
 * The floors themselves cannot catch it: setting one to 100 only proves the
 * glob matches something, not that it matches the right things.
 */
describe("coverage configuration (spec 40)", () => {
  const coverage = (config as { test?: { coverage?: { include?: string[]; exclude?: string[] } } })
    .test?.coverage;

  it("measures only source: named extensions, in src and scripts", () => {
    expect(coverage?.include).toEqual(["src/**/*.{ts,tsx}", "scripts/**/*.{ts,tsx}"]);
  });

  it("points every per-directory floor at a directory that EXISTS", () => {
    // A threshold whose glob matches no file is silently ignored — vitest does
    // not warn. Adding `"scripts/typo-lib/**": {statements: 100}` keeps the
    // build green, so renaming scripts/lib would quietly drop its 97% floor.
    // This is round 1's defect moved from `exclude` to `thresholds`: a gate
    // that cannot fail reads as protection while providing none.
    const thresholds = (
      config as { test?: { coverage?: { thresholds?: Record<string, unknown> } } }
    ).test?.coverage?.thresholds;
    expect(thresholds).toBeDefined();

    const globs = Object.keys(thresholds!).filter((k) => k.includes("*"));
    expect(globs.length, "the per-directory floors are gone").toBeGreaterThan(0);

    const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
    for (const glob of globs) {
      const dir = resolve(repoRoot, glob.replace(/\/\*+$/, ""));
      expect(existsSync(dir), `threshold glob matches no directory: ${glob}`).toBe(true);
      const files = readdirSync(dir, { recursive: true }) as string[];
      expect(
        files.some((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f)),
        `threshold glob matches no source files: ${glob}`,
      ).toBe(true);
    }
  });

  it("excludes tests, declarations and the two deliberate files, and nothing else", () => {
    // Each needs a stated reason (CON-COV-002); this pins the list so a third
    // one cannot be slipped in to flatter the number without a test changing.
    // Named here, not taken from vitest's defaults: those are empty in vitest 4.
    expect([...(coverage?.exclude ?? [])].sort()).toEqual([
      "**/*.d.ts",
      "**/*.test.{ts,tsx}",
      "src/components/TrekMap.tsx",
      "src/main.tsx",
    ]);
  });
});
