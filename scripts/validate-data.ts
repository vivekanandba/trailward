/**
 * validate-data — fails CI if src/data/treks.json is missing or malformed.
 * The deploy job depends on this passing (alongside tests).
 *
 * Enforces the full data-model contract (specs/01-data-model.md) via the same
 * validateDataset the app and pipeline use: every record valid + unique ids.
 * The work lives behind an I/O seam (spec 40) so the failure paths — missing
 * file, unparseable JSON, an invalid record — are asserted, not assumed.
 */
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import { hasEmail, photosOf } from "../src/lib/credit";
import { validateDataset } from "../src/lib/trek";
import type { Trek } from "../src/lib/trek";
import { nodeIO, type BuildIO } from "./lib/buildIO";
import { countDefects } from "./lib/tidyPlaces";

const here = dirname(fileURLToPath(import.meta.url));

/**
 * The most of each known defect the dataset may hold (spec 31). These only go
 * down: lower one when a fix lands, and never raise one to let a build through.
 */
export const DEFECT_CEILINGS: ReturnType<typeof countDefects> = {
  otherScript: 435,
  atOrBelowSea: 8,
  twins: 0,
};

const DEFECT_LABELS: Record<keyof typeof DEFECT_CEILINGS, string> = {
  otherScript: "name(s) with no Latin letters",
  atOrBelowSea: "record(s) at or below 0 m",
  twins: "same-named pair(s) within 300 m",
};

/** Refuses more of a defect than its ceiling; says when a ceiling can come down. */
export function checkCeilings(
  treks: Trek[],
  log: (line: string) => void,
  ceilings = DEFECT_CEILINGS,
): void {
  const counts = countDefects(treks);
  const keys = Object.keys(ceilings) as (keyof typeof ceilings)[];
  const over = keys.filter((k) => counts[k] > ceilings[k]);
  for (const k of keys.filter((k) => counts[k] < ceilings[k])) {
    log(`[validate-data] ${counts[k]} ${DEFECT_LABELS[k]}: lower its ceiling from ${ceilings[k]}`);
  }
  if (over.length > 0) {
    throw new Error(
      over
        .map((k) => `${counts[k]} ${DEFECT_LABELS[k]}, at most ${ceilings[k]} allowed`)
        .join("; ") + " — run npm run tidy:data, or fix the source (spec 31)",
    );
  }
}

/** Returns the record count. Throws with a human reason on any failure. */
export function runValidateData(io: BuildIO, dataPath: string, ceilings = DEFECT_CEILINGS): number {
  if (!io.exists(dataPath)) {
    throw new Error(`${dataPath} is missing — the app has no dataset to serve`);
  }
  // Read and parse are separated on purpose. With the read inside the try, an
  // EISDIR or EACCES was reported as "is not valid JSON" — a check that
  // misdiagnoses is worse than no check (CON-VER-005), because it sends whoever
  // reads the CI log after a problem that does not exist.
  let raw: string;
  try {
    raw = io.readFile(dataPath);
  } catch (err) {
    throw new Error(`${dataPath} could not be read: ${(err as Error).message}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`${dataPath} is not valid JSON`);
  }
  const result = validateDataset(parsed);
  if (!result.ok) throw new Error(result.error);
  const leaky = result.treks.filter((t) => photosOf(t).some((p) => hasEmail(p.attribution)));
  if (leaky.length > 0) {
    const ids = leaky.map((t) => t.id).join(", ");
    throw new Error(
      `email address in the photo credit of ${ids} — run npm run tidy:data (spec 31)`,
    );
  }
  checkCeilings(result.treks, (line) => io.log(line), ceilings);
  io.log(`[validate-data] ok — ${result.treks.length} trek record(s)`);
  return result.treks.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    runValidateData(nodeIO, resolve(here, "../src/data/treks.json"));
  } catch (err) {
    console.error(`[validate-data] FAILED: ${(err as Error).message}`);
    process.exit(1);
  }
}
