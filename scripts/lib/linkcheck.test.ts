import { describe, it, expect } from "vitest";
import { classifyLink, deadLinkVerdict, listedDead, sameTarget, summarise } from "./linkcheck";

describe("classifyLink (spec 37)", () => {
  it("treats 2xx as ok", () => {
    expect(classifyLink({ status: 200, url: "https://a/x", finalUrl: "https://a/x" })).toBe("ok");
    expect(classifyLink({ status: 204, url: "https://a/x", finalUrl: "https://a/x" })).toBe("ok");
  });

  it("reports a genuine redirect as moved, but a fragment difference as ok", () => {
    expect(classifyLink({ status: 200, url: "https://a/x", finalUrl: "https://a/y" })).toBe(
      "moved",
    );
    // fetch never sends the fragment, so #anchor always looks like a redirect.
    expect(classifyLink({ status: 200, url: "https://a/x#frag", finalUrl: "https://a/x" })).toBe(
      "ok",
    );
    // A trailing slash is not a move either.
    expect(classifyLink({ status: 200, url: "https://a/x/", finalUrl: "https://a/x" })).toBe("ok");
  });

  it("classifies bot walls as UNVERIFIED, not failed — a checker that cries wolf is ignored", () => {
    for (const status of [403, 429, 999]) {
      expect(classifyLink({ status, url: "https://a/x", finalUrl: "https://a/x" })).toBe(
        "unverified",
      );
    }
  });

  it("fails on 404 and 5xx and on a thrown network error", () => {
    expect(classifyLink({ status: 404, url: "https://a/x", finalUrl: "https://a/x" })).toBe(
      "failed",
    );
    expect(classifyLink({ status: 500, url: "https://a/x", finalUrl: "https://a/x" })).toBe(
      "failed",
    );
    expect(classifyLink({ status: 0, url: "https://a/x", finalUrl: "", error: "ENOTFOUND" })).toBe(
      "failed",
    );
  });
});

describe("sameTarget", () => {
  it("ignores fragments and trailing slashes, respects everything else", () => {
    expect(sameTarget("https://a/x#f", "https://a/x")).toBe(true);
    expect(sameTarget("https://a/x/", "https://a/x")).toBe(true);
    expect(sameTarget("https://a/x", "https://a/y")).toBe(false);
    expect(sameTarget("https://a/x?q=1", "https://a/x")).toBe(false);
  });
});

describe("summarise (advisory — visible, never blocking)", () => {
  it("counts each outcome and never signals failure through an exit code", () => {
    const report = summarise([
      { url: "https://a/1", outcome: "ok" },
      { url: "https://a/2", outcome: "failed", status: 404 },
      { url: "https://a/3", outcome: "unverified", status: 403 },
      { url: "https://a/4", outcome: "moved", finalUrl: "https://a/4x" },
    ]);
    expect(report.counts).toEqual({ ok: 1, failed: 1, unverified: 1, moved: 1 });
    expect(report.text).toContain("1 failed");
    expect(report.text).toContain("https://a/2");
    // Advisory: a third party's outage must not block a merge.
    expect(report.exitCode).toBe(0);
  });
});

describe("deadLinkVerdict — what the dead-link issue is told (spec 37)", () => {
  const ok = { url: "https://a/ok", outcome: "ok", status: 200 } as const;
  const gone = { url: "https://a/gone", outcome: "failed", status: 404 } as const;
  const down = { url: "https://b/down", outcome: "failed", status: 503 } as const;
  const silent = { url: "https://c/silent", outcome: "failed", status: 0 } as const;
  const walled = { url: "https://d/walled", outcome: "unverified", status: 429 } as const;

  it("files a page the site says is not there, by name", () => {
    const v = deadLinkVerdict([ok, gone, walled]);
    expect(v.result).toBe("failure");
    expect(v.message).toContain("https://a/gone (404)");
    expect(v.message).not.toContain("https://d/walled");
  });

  it("does not list an outage as a dead link", () => {
    // GeoNames answered 503 for 16 links on 2026-12-15 and all were back a week later.
    const v = deadLinkVerdict([gone, down, silent]);
    expect(v.message).not.toContain("https://b/down");
    expect(v.message).not.toContain("https://c/silent");
    expect(v.message).toContain("2 more could not be checked");
  });

  it("closes only when each link it listed was seen alive or has left the data", () => {
    const before = [gone.url];
    const now = (r: object) => deadLinkVerdict([ok, { ...gone, ...r }], before).result;
    expect(now({ outcome: "ok", status: 200 })).toBe("success");
    expect(now({ outcome: "moved", status: 200 })).toBe("success");
    expect(deadLinkVerdict([ok], before).result).toBe("success");
    // A bot wall, an outage or silence on that link is not a recovery.
    expect(now({ outcome: "unverified", status: 429 })).toBe("skipped");
    expect(now({ outcome: "unverified", status: 403 })).toBe("skipped");
    expect(now({ outcome: "failed", status: 503 })).toBe("skipped");
    expect(now({ outcome: "failed", status: 0 })).toBe("skipped");
  });

  it("is not held open by other links it could not check, but counts them", () => {
    // Thousands sit behind GeoNames' bot wall every week; none was ever listed.
    const v = deadLinkVerdict([ok, walled, down], [ok.url]);
    expect(v.result).toBe("success");
    expect(v.message).toContain("1 more could not be checked");
    expect(v.message).toContain("1 behind a bot wall");
  });

  it("carries an uncleared link forward, so a later run cannot forget it", () => {
    // Week 1 lists both; week 2 sees one walled; week 3 clears only the other.
    const other = { ...gone, url: "https://a/other" };
    const week1 = deadLinkVerdict([gone, other]).message;
    const wall = { ...other, outcome: "unverified", status: 429 } as const;
    const week2 = deadLinkVerdict([gone, wall], listedDead([week1]));
    expect(week2.message).toContain("https://a/other (dead before; 429 this time)");
    const listed = listedDead([week1, week2.message]);
    expect(listed).toEqual([gone.url, other.url]);
    expect(deadLinkVerdict([{ ...gone, outcome: "ok" }, wall], listed).result).toBe("skipped");
  });

  it("with the listed links unknown, closes only when every link was verified", () => {
    expect(deadLinkVerdict([ok], null).result).toBe("success");
    expect(deadLinkVerdict([ok, walled], null).result).toBe("skipped");
    expect(deadLinkVerdict([ok, down], null).result).toBe("skipped");
    // and the unknown is not forgotten by the next list
    expect(listedDead([deadLinkVerdict([gone], null).message])).toBeNull();
  });

  it("does not know the list when it was cut short, missing or edited", () => {
    const many = Array.from({ length: 101 }, (_, i) => ({ ...gone, url: `https://a/${i}` }));
    expect(listedDead([deadLinkVerdict(many).message])).toBeNull();
    expect(listedDead(["no list here"])).toBeNull();
    expect(listedDead(["```\nsomething else\n```"])).toBeNull();
    expect(listedDead([])).toBeNull();
  });

  it("never reads a run that verified nothing as clear", () => {
    expect(deadLinkVerdict([]).result).toBe("skipped");
    expect(deadLinkVerdict([walled]).result).toBe("skipped");
  });

  it("stays inside an issue body however many links die at once", () => {
    const many = Array.from({ length: 5000 }, (_, i) => ({
      ...gone,
      url: `https://a/${"x".repeat(200)}/${i}`,
    }));
    const v = deadLinkVerdict(many);
    expect(v.message.length).toBeLessThan(60_000);
    expect(v.message).toContain("5000 links");
    expect(v.message).toContain("4900 more");
  });
});
