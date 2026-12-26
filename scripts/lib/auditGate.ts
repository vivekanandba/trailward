/**
 * Decide what an `npm audit --json` report means (spec 42 §F).
 *
 * npm exits 1 both for "there are advisories" and for "the registry did not
 * answer", so its exit code alone cannot be the gate: an outage would read as a
 * vulnerability (CON-VER-005, CON-VER-012).
 */
export const SEVERITIES = ["info", "low", "moderate", "high", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** An advisory with no fix, accepted by a person until a date. */
export interface AuditException {
  /** GHSA id. One advisory, never a package or a severity. */
  id: string;
  reason: string;
  /** Last day it applies, YYYY-MM-DD. */
  expires: string;
}

export interface Advisory {
  id: string;
  package: string;
  severity: Severity;
  title: string;
}

export interface AuditVerdict {
  blocking: Advisory[];
  excepted: Advisory[];
  /** Advisories below the level: printed, never blocking. */
  below: Advisory[];
}

/** An exception may not outlive a quarter: "until fixed" is how one becomes permanent. */
export const MAX_EXCEPTION_DAYS = 90;
const DAY_MS = 86_400_000;

/** The advisories in a report, once each. Throws when the audit did not happen. */
export function advisoriesIn(report: unknown): Advisory[] {
  const r = report as {
    message?: string;
    error?: { code?: string; summary?: string };
    vulnerabilities?: Record<string, { via?: unknown[] }>;
  } | null;
  if (r?.error) {
    // An unreachable registry leaves `error` blank and explains itself in `message`.
    const why = [r.error.code, r.error.summary, r.message].filter(Boolean).join(" ");
    throw new Error(`npm audit failed: ${why || "no reason given"}`);
  }
  if (!r?.vulnerabilities) throw new Error("npm audit returned no vulnerabilities field");
  const found = new Map<string, Advisory>();
  for (const { via } of Object.values(r.vulnerabilities)) {
    for (const v of via ?? []) {
      // A string names another vulnerable package, whose own entry has the advisory.
      if (typeof v === "string") continue;
      const a = v as { url?: string; name?: string; severity?: string; title?: string };
      const id = a.url?.split("/").pop();
      if (!id || !SEVERITIES.includes(a.severity as Severity)) {
        throw new Error(`npm audit reported an advisory this gate cannot read: ${a.title}`);
      }
      found.set(id, {
        id,
        package: a.name ?? "?",
        severity: a.severity as Severity,
        title: a.title ?? "",
      });
    }
  }
  return [...found.values()];
}

/** What is wrong with the exceptions themselves. `today` is YYYY-MM-DD. */
export function exceptionProblems(exceptions: AuditException[], today: string): string[] {
  return exceptions.flatMap((e) => {
    if (!/^GHSA-/.test(e.id)) return [`${e.id}: an exception names one GHSA advisory`];
    if (!e.reason?.trim()) return [`${e.id}: no reason given`];
    const until = /^\d{4}-\d{2}-\d{2}$/.test(e.expires) ? Date.parse(e.expires) : NaN;
    if (Number.isNaN(until)) return [`${e.id}: "${e.expires}" is not a YYYY-MM-DD date`];
    if (e.expires < today) return [`${e.id}: exception expired on ${e.expires}`];
    if (until - Date.parse(today) > MAX_EXCEPTION_DAYS * DAY_MS)
      return [`${e.id}: expires more than ${MAX_EXCEPTION_DAYS} days out`];
    return [];
  });
}

export function judge(
  advisories: Advisory[],
  level: Severity,
  exceptions: AuditException[],
): AuditVerdict {
  const floor = SEVERITIES.indexOf(level);
  const verdict: AuditVerdict = { blocking: [], excepted: [], below: [] };
  for (const a of advisories) {
    if (SEVERITIES.indexOf(a.severity) < floor) verdict.below.push(a);
    else if (exceptions.some((e) => e.id === a.id)) verdict.excepted.push(a);
    else verdict.blocking.push(a);
  }
  return verdict;
}
