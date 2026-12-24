/**
 * check-names — a read-only report: do public records bear out the names already
 * on detected pins? (spec 47 §F). Writes no file and touches no issue; what to do
 * about a name that isn't borne out is for a person to decide.
 *
 *   npm run check:names                  # every community name
 *   npm run check:names -- --inferred 20 # and 20 of the names inferred from a neighbour
 *
 * Exits 1 when any source did not answer: the report is then incomplete.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { DetectedSummit } from "./build-detect";
import { checkerFor, type Suggestion } from "./apply-name-issues";
import type { HumanNames } from "./sources/detected";
import type { Verdict } from "./sources/namecheck";

/** Pure: which names to check. The same data and count give the same sample. */
export function namesToCheck(
  summits: DetectedSummit[],
  human: HumanNames,
  inferred: number,
): Suggestion[] {
  const community = Object.entries(human).map(([pinId, h]) => ({ pinId, name: h.name }));
  const rest = summits.filter((s) => s.inferredFrom && !human[s.id]);
  const n = Math.min(inferred, rest.length);
  const sample = Array.from({ length: n }, (_, i) => rest[Math.floor((i * rest.length) / n)]);
  return [...community, ...sample.map((s) => ({ pinId: s.id, name: s.name }))];
}

/** One line per name: what was found, and where. */
export function describeVerdict(s: Suggestion, v: Verdict): string {
  const head = `${v.status}\t${s.pinId}\t${s.name}`;
  switch (v.status) {
    case "corroborated":
      return `${head}\t${v.evidence.map((e) => `${e.name} ${e.url}`).join("; ")}`;
    case "contradicted":
      return `${head}\t${v.others.map((o) => `${o.name} ${o.url}`).join("; ")}`;
    case "too_new":
      return `${head}\t${v.matches.map((o) => `${o.name} ${o.url}`).join("; ")}`;
    case "not_found":
      return `${head}\t${v.nearMisses.map((m) => `${m.url}: ${m.why}`).join("; ")}`;
    case "could_not_check":
      return `${head}\t${v.unreachable.join(", ")}`;
  }
}

/** Checks each name in turn and returns how many had each answer. */
export async function report(
  names: Suggestion[],
  check: (s: Suggestion, body: string) => Promise<Verdict>,
  say: (line: string) => void,
): Promise<Partial<Record<Verdict["status"], number>>> {
  const counts: Partial<Record<Verdict["status"], number>> = {};
  for (const s of names) {
    const v = await check(s, "");
    counts[v.status] = (counts[v.status] ?? 0) + 1;
    say(describeVerdict(s, v));
  }
  return counts;
}

async function main(): Promise<void> {
  const at = process.argv.indexOf("--inferred");
  const inferred = at < 0 ? 0 : Number(process.argv[at + 1]);
  if (!Number.isInteger(inferred) || inferred < 0) throw new Error("--inferred needs a count");
  const file = (name: string): string =>
    fileURLToPath(new URL(`./detected/${name}`, import.meta.url));
  const summits = JSON.parse(readFileSync(file("india-detected.json"), "utf8")) as DetectedSummit[];
  const human = existsSync(file("human-names.json"))
    ? (JSON.parse(readFileSync(file("human-names.json"), "utf8")) as HumanNames)
    : {};
  const known = new Set(summits.map((s) => s.id));
  const names = namesToCheck(summits, human, inferred);
  const gone = names.filter((s) => !known.has(s.pinId));
  for (const s of gone) console.log(`pin gone\t${s.pinId}\t${s.name}`);
  console.log(`${Object.keys(human).length} community name(s), ${inferred} inferred asked for`);
  const counts = await report(
    names.filter((s) => known.has(s.pinId)),
    checkerFor(summits),
    (line) => console.log(line),
  );
  console.log(JSON.stringify(counts));
  if (counts.could_not_check) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error((err as Error).message);
    process.exit(1);
  });
}
