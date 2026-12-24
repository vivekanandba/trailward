/**
 * restore-trails — put back the trails and trailhead POIs that weekly refreshes
 * dropped before discovery carried them (spec 14).
 *
 * It reads every version of src/data/treks.json on the current branch's history
 * and copies the newest trail and POIs found there onto the same record today.
 * Nothing is fetched, guessed or redrawn: what comes back is geometry OSM once
 * returned. "The same record" is the same id at the same place, because terrain
 * ids are reused by rescans and an id alone proves nothing.
 *
 * Deterministic and idempotent, so it can be re-run after a merge:
 *   npx tsx scripts/restore-trails.ts && npm run derive:data
 * It would also bring back a trail someone removed on purpose since it was last
 * seen, so read the names it prints.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";
import type { Trek } from "../src/lib/trek";
import { validateDataset } from "../src/lib/trek";
import { nodeIO, type BuildIO } from "./lib/buildIO";
import { samePlace, withKnownClimb } from "./lib/carryover";
import { regionFreeId } from "./migrate-region-free";

const DATASET = "src/data/treks.json";

type Trail = NonNullable<Trek["trail"]>;
type Pois = NonNullable<Trek["pois"]>;

/** The dataset as one commit left it; `day` is that commit's date, UTC. */
export interface Version {
  day: string;
  treks: Trek[];
}

/** The newest value seen, and the day it is dated. */
interface Seen<T> {
  value: T;
  day: string;
  /** Still there in the version last read. */
  open: boolean;
}
export interface Sightings {
  trail: Map<string, Seen<Trail>>;
  pois: Map<string, Seen<Pois>>;
}

const shape = {
  trail: (t: Trail): string => JSON.stringify(t.coords),
  pois: (ps: Pois): string => JSON.stringify(ps.map((p) => [p.kind, p.lat, p.lng])),
};

/**
 * Read one version's values into `seen`. A value unchanged since the version
 * before keeps its first date: a commit that only touched names also repeats
 * it, so a later date would claim a sighting nobody can show. A value that
 * vanished and came back was fetched again, and is dated anew.
 */
function readField<T>(
  seen: Map<string, Seen<T>>,
  now: Map<string, T>,
  day: string,
  shapeOf: (v: T) => string,
  ownDay: (v: T) => string | undefined,
  merge: (v: T, before: T) => T,
): void {
  for (const [id, s] of seen) if (!now.has(id)) s.open = false;
  for (const [id, value] of now) {
    const last = seen.get(id);
    const same = last !== undefined && shapeOf(last.value) === shapeOf(value);
    seen.set(id, {
      value: same ? merge(value, last.value) : value,
      day: ownDay(value) ?? (same && last.open ? last.day : day),
      open: true,
    });
  }
}

/** The newest trail and POIs each of `current` has had, `versions` oldest first. */
export function findSightings(current: Trek[], versions: Iterable<Version>): Sightings {
  const byId = new Map(current.map((t) => [t.id, t]));
  const seen: Sightings = { trail: new Map(), pois: new Map() };
  for (const { day, treks } of versions) {
    const trails = new Map<string, Trail>();
    const pois = new Map<string, Pois>();
    for (const t of treks) {
      if (!t.trail && !t.pois) continue;
      const id = regionFreeId(t.id); // before spec 30 ids ended in their region
      const now = byId.get(id);
      if (!now || !samePlace(t, now)) continue;
      if (t.trail && !trails.has(id)) trails.set(id, t.trail);
      if (t.pois && !pois.has(id)) pois.set(id, t.pois);
    }
    readField(
      seen.trail,
      trails,
      day,
      shape.trail,
      (v) => v.seenOn,
      (v, before) => withKnownClimb(v, before) ?? v,
    );
    readField(
      seen.pois,
      pois,
      day,
      shape.pois,
      (v) => v[0]?.seenOn,
      (v) => v,
    );
  }
  return seen;
}

/** `current` with what it lost put back, and undated values dated. */
export function restore(current: Trek[], seen: Sightings): Trek[] {
  return current.map((t) => {
    const trail = seen.trail.get(t.id);
    const pois = seen.pois.get(t.id);
    const out = { ...t };
    // A value the record has now is never replaced, only dated.
    if (
      trail &&
      (!t.trail || (!t.trail.seenOn && shape.trail(t.trail) === shape.trail(trail.value)))
    )
      out.trail = { ...(t.trail ?? trail.value), seenOn: trail.day };
    if (pois && (!t.pois || shape.pois(t.pois) === shape.pois(pois.value)))
      out.pois = (t.pois ?? pois.value).map((p) => ({ ...p, seenOn: p.seenOn ?? pois.day }));
    return out;
  });
}

/** Every committed version of the dataset, oldest first, one in memory at a time. */
export function* datasetVersions(git: (args: string[]) => string): Generator<Version> {
  if (git(["rev-parse", "--is-shallow-repository"]).trim() !== "false") {
    throw new Error("[trails] refusing to run: this clone is shallow, so history is missing");
  }
  const log = git(["log", "--first-parent", "--reverse", "--format=%H %ct", "--", DATASET]);
  for (const line of log.split("\n").filter(Boolean)) {
    const [hash, time] = line.split(" ");
    yield {
      day: new Date(Number(time) * 1000).toISOString().slice(0, 10),
      treks: JSON.parse(git(["show", `${hash}:${DATASET}`])) as Trek[],
    };
  }
}

export function runRestoreTrails(io: BuildIO, root: string, versions: Iterable<Version>): void {
  const path = `${root}/${DATASET}`;
  const before = JSON.parse(io.readFile(path)) as Trek[];
  const after = restore(before, findSightings(before, versions));
  const ds = validateDataset(after);
  if (!ds.ok) throw new Error(`[trails] refusing to write: ${ds.error}`);
  for (const [i, t] of after.entries()) {
    const back = (["trail", "pois"] as const).filter((f) => !before[i][f] && t[f]);
    if (back.length === 0) continue;
    const day = t.trail && back.includes("trail") ? t.trail.seenOn : t.pois?.[0].seenOn;
    io.log(`[trails] ${t.id} (${t.name}): ${back.join(", ")} back, last seen ${day}`);
  }
  const count = (treks: Trek[], f: "trail" | "pois"): number => treks.filter((t) => t[f]).length;
  io.writeFile(path, `${JSON.stringify(after)}\n`);
  io.log(
    `[trails] ${after.length} records: trail ${count(before, "trail")} → ${count(after, "trail")}, ` +
      `pois ${count(before, "pois")} → ${count(after, "pois")}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const git = (args: string[]): string =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 2 ** 30 });
  try {
    runRestoreTrails(nodeIO, root, datasetVersions(git));
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
}
