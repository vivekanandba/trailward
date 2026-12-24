/**
 * tidy-data: applies the merge rules discovery uses (lib/tidyPlaces.ts, spec 31)
 * to the committed dataset, without a network rebuild. Deterministic, and a
 * second run changes nothing, so it can be re-run after any other data change.
 *
 *   npx tsx scripts/tidy-data.ts [--dry-run]   # then: npm run derive:data
 *
 * Prints every record it names, merges or drops with the reason, and the
 * same-named pairs 300 m to 1 km apart that it leaves alone.
 */
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import type { Trek } from "../src/lib/trek";
import { validateDataset } from "../src/lib/trek";
import { onlyOtherScript } from "../src/lib/sourcedName";
import { nodeIO, type BuildIO } from "./lib/buildIO";
import { SLUGS_FILE, readRegistry } from "./lib/slugs";
import {
  SAME_NAME_KM,
  countDefects,
  sameNamePairs,
  tidyPlaces,
  type NamedSummit,
  type NotAHill,
} from "./lib/tidyPlaces";

const read = <T>(io: BuildIO, path: string): T => JSON.parse(io.readFile(path)) as T;

export function runTidyData(io: BuildIO, repoRoot: string, dryRun = false): void {
  const file = `${repoRoot}/src/data/treks.json`;
  const before = read<Trek[]>(io, file);
  const extra = read<NamedSummit[]>(io, `${repoRoot}/scripts/extra/india-extra-summits.json`);
  const geonames = read<NamedSummit[]>(io, `${repoRoot}/scripts/geonames/india-summits.json`);
  const notHills = read<NotAHill[]>(io, `${repoRoot}/scripts/seed/not-hills.json`);
  const registry = readRegistry(io.readFile(`${repoRoot}/${SLUGS_FILE}`));

  // A name the snapshot has since gained in Latin letters, on the same record.
  const byId = new Map(extra.map((s) => [s.fullId, s]));
  let renamed = 0;
  const current = before.map((t) => {
    const s = byId.get(t.id);
    if (t.tier === "curated" || !s || s.name === t.name || !onlyOtherScript(t.name)) return t;
    renamed++;
    return { ...t, name: s.name, ...(s.altNames ? { altNames: s.altNames } : {}) };
  });

  const { treks, report } = tidyPlaces(current, {
    summits: [...geonames, ...extra],
    notHills,
    known: new Set(before.map((t) => t.id)),
    hasPage: new Set(Object.values(registry).map((e) => e.id)),
  });
  const ds = validateDataset(treks);
  if (!ds.ok) throw new Error(`[tidy] dataset invalid: ${ds.error}`);

  for (const n of report.named) io.log(`named\t${n.id}\t${n.name}\t${n.from}`);
  for (const m of report.merged) {
    io.log(`merged\t${m.dropped}\tinto ${m.kept}\t${m.name}\t${m.metres} m`);
  }
  for (const d of report.dropped) io.log(`dropped\t${d.id}\t${d.name}\t${d.reason}`);
  for (const id of report.credits) io.log(`credit\t${id}\temail address removed`);
  for (const p of sameNamePairs(treks, 1).filter((x) => x.km > SAME_NAME_KM)) {
    io.log(`left apart\t${p.a.id}\t${p.b.id}\t${p.a.name}\t${Math.round(p.km * 1000)} m`);
  }
  const counts = (list: Trek[]): string =>
    `${list.length} records, ${JSON.stringify(countDefects(list))}`;
  io.log(
    `[tidy] ${renamed} shown in Latin letters, ${report.named.length} unnamed pins named, ` +
      `${report.merged.length} merged, ${report.dropped.length} dropped`,
  );
  io.log(`[tidy] before: ${counts(before)}; after: ${counts(treks)}`);
  if (!dryRun) io.writeFile(file, JSON.stringify(ds.treks) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    runTidyData(nodeIO, root, process.argv.includes("--dry-run"));
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
}
