/**
 * Readers for the committed inputs discovery is built from (spec 31).
 *
 * A failed read must never pass for "no summits": every record of that tier
 * would be missing from the rebuilt dataset, with nothing saying why.
 */
import { existsSync, readFileSync } from "node:fs";

/**
 * The usable records of a committed summit file. Dropped ones are counted out
 * loud, and a file with none left is an error naming it.
 */
export function readSnapshot<T extends { lat: number; lng: number }>(
  file: string,
  usable: (record: T) => boolean = () => true,
): T[] {
  const records = parse(file);
  if (!Array.isArray(records)) throw new Error(`[snapshot] ${file} is not a JSON array`);
  const kept = (records as T[]).filter(
    (r) => Number.isFinite(r?.lat) && Number.isFinite(r?.lng) && usable(r),
  );
  if (kept.length === 0) {
    throw new Error(`[snapshot] ${file}: none of its ${records.length} records is a usable summit`);
  }
  if (kept.length < records.length) {
    const dropped = records.length - kept.length;
    console.warn(`[snapshot] ${file}: dropped ${dropped} of ${records.length} records as unusable`);
  }
  return kept;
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
