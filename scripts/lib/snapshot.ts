/**
 * Readers for the committed inputs discovery is built from (spec 31).
 *
 * A failed read must never pass for "no summits": every record of that tier
 * would be missing from the rebuilt dataset, with nothing saying why.
 */
import { existsSync, readFileSync } from "node:fs";

/** A committed summit file: a non-empty JSON array, or an error naming the file. */
export function readSnapshot<T>(file: string): T[] {
  const records = parse(file);
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error(`[snapshot] ${file} holds no summits: expected a non-empty JSON array`);
  }
  return records as T[];
}

export type AcceptedNames = Record<string, { name: string; issue: number }>;

/** Community names by pin id. Absent until the first one is accepted (spec 29). */
export function readNames(file: string): AcceptedNames {
  if (!existsSync(file)) return {};
  const names = parse(file);
  if (typeof names !== "object" || names === null || Array.isArray(names)) {
    throw new Error(`[snapshot] ${file} is not a JSON object of names by pin id`);
  }
  return names as AcceptedNames;
}

function parse(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`[snapshot] cannot read ${file}: ${(err as Error).message}`);
  }
}
