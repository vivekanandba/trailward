/**
 * Dependency audit gate (spec 42 §F, CON-SEC-002/003).
 *   npm run check:audit -- shipped   what a visitor's browser runs: any advisory fails
 *   npm run check:audit -- build     everything installed: high and critical fail
 *
 * Exit: 0 clean, 1 advisories or a bad exception, 2 the audit did not happen.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  advisoriesIn,
  exceptionProblems,
  judge,
  type Advisory,
  type AuditException,
  type Severity,
} from "./lib/auditGate";

const TREES: Record<string, { level: Severity; args: string[] }> = {
  shipped: { level: "low", args: ["--omit=dev"] },
  build: { level: "high", args: [] },
};

const name = process.argv[2] ?? "";
const tree = TREES[name];
if (!tree) {
  console.error(`usage: check-audit.ts ${Object.keys(TREES).join("|")}`);
  process.exit(2);
}

const exceptions = JSON.parse(
  readFileSync(new URL("./audit-exceptions.json", import.meta.url), "utf8"),
) as AuditException[];

const run = spawnSync("npm", ["audit", "--json", ...tree.args], {
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
});
let advisories: Advisory[];
try {
  advisories = advisoriesIn(JSON.parse(run.stdout));
} catch (e) {
  console.error(`::error::${name} tree NOT audited: ${(e as Error).message}\n${run.stderr ?? ""}`);
  process.exit(2);
}

const line = (a: Advisory) => `  ${a.severity}  ${a.package}  ${a.id}  ${a.title}`;
const { blocking, excepted, below } = judge(advisories, tree.level, exceptions);
const problems = exceptionProblems(exceptions, new Date().toISOString().slice(0, 10));

console.log(`${name} tree: ${advisories.length} advisories, failing at ${tree.level} and above`);
if (below.length) console.log(`Below the level, not blocking:\n${below.map(line).join("\n")}`);
if (excepted.length) console.log(`Excepted until a date:\n${excepted.map(line).join("\n")}`);
if (blocking.length) console.error(`::error::Blocking:\n${blocking.map(line).join("\n")}`);
for (const p of problems) console.error(`::error::scripts/audit-exceptions.json ${p}`);
process.exit(blocking.length || problems.length ? 1 : 0);
