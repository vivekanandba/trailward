/**
 * name-extras: asks OSM for the current names of the committed extra summits
 * shown in a script with no Latin letters, and shows the Latin name OSM gives
 * them (`name:en`, `int_name`), keeping the original beside it (spec 31). Names
 * only: `build:extra` re-sweeps positions and heights. One small query, hand-run.
 *
 *   npx tsx scripts/name-extras.ts   # then: npm run tidy:data && npm run derive:data
 */
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import { onlyOtherScript } from "../src/lib/sourcedName";
import { nodeIO, type BuildIO } from "./lib/buildIO";
import { fetchOverpass } from "./sources/overpass";
import { applyLatinNames, type ExtraSummit } from "./sources/extrasummits";

export async function runNameExtras(
  io: BuildIO,
  file: string,
  ask: (query: string) => Promise<unknown> = fetchOverpass,
): Promise<void> {
  const summits = JSON.parse(io.readFile(file)) as ExtraSummit[];
  const asked = summits.filter((s) => s.fullId.startsWith("osmx-") && onlyOtherScript(s.name));
  if (asked.length === 0) return io.log("[names] every OSM summit has a Latin name");
  const json = await ask(
    `[out:json][timeout:60];node(id:${asked.map((s) => s.id).join(",")});out;`,
  );
  const answered = (json as { elements?: unknown[] })?.elements?.length ?? 0;
  // An empty answer is not "no names": refuse it rather than report success.
  if (answered === 0) throw new Error("[names] OSM returned no nodes");
  const next = applyLatinNames(summits, json);
  const left = next.filter((s) => onlyOtherScript(s.name)).length;
  io.writeFile(file, JSON.stringify(next) + "\n");
  io.log(`[names] asked for ${asked.length}, ${answered} answered, ${left} still without one`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const here = dirname(fileURLToPath(import.meta.url));
  runNameExtras(nodeIO, resolve(here, "extra/india-extra-summits.json")).catch((err) => {
    console.error((err as Error).message);
    process.exit(1);
  });
}
