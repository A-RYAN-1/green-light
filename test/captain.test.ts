import { describe, expect, it } from "vitest";
import { evaluateRelease } from "../src/engine/index.js";
import { ALERT_MARKER, alertCommentAdf, alertMarker, newlyRed, COMMENT_MARKER, CaptainError, blockerCommentAdf, releaseNotesStorage, blockerComment, blockersOf, FIX_HINT, issueStatus, asIfDone, pickVersion, cleanProjectKey, cleanSpaceKey, validateTransition, releaseNotesDraft, verdictText, goNoGoText } from "../src/captain/captain.js";
import type { ReleaseResult } from "../src/engine/index.js";
import { item as wi, release as rel } from "./fixtures.js";

const finding = (rule: any, severity: any, itemKey: string, message: string) => ({ rule, severity, itemKey, message, url: `https://x/${itemKey}` });

const result: ReleaseResult = {
  releaseId: "1",
  name: "Mobile 2.4.0",
  verdict: "red",
  items: [
    { key: "M-1", summary: "Login", url: "https://x/M-1", verdict: "red", findings: [finding("done-pr-not-merged", "red", "M-1", "PR open")] },
    { key: "M-2", summary: "Search", url: "https://x/M-2", verdict: "amber", findings: [finding("build-running", "amber", "M-2", "Build running")] },
    { key: "M-3", summary: "Profile", url: "https://x/M-3", verdict: "green", findings: [] },
  ],
  releaseFindings: [{ rule: "no-runbook", severity: "red", message: "No runbook", url: "https://x/rel" }],
  counts: { green: 1, amber: 1, red: 1 },
  score: 33,
};

describe("pickVersion", () => {
  const v = [
    { id: "1", name: "2.3", released: true, archived: false },
    { id: "2", name: "2.5", released: false, archived: false, releaseDate: "2026-12-20" },
    { id: "3", name: "2.4", released: false, archived: false, releaseDate: "2026-12-01" },
    { id: "4", name: "2.2", released: false, archived: true },
  ];
  it("finds by name ignoring case", () => expect(pickVersion(v, " 2.4 ").id).toBe("3"));
  it("reads accept a name without its prefix only when one version ends with it", () => {
    const w = [{ id: "9", name: "Mobile 2.4.0", released: false, archived: false }, { id: "6", name: "Mobile 2.4.0.1", released: false, archived: false }, { id: "8", name: "Version 1.0", released: true, archived: false }];
    expect(pickVersion(w, "2.4.0").id).toBe("9");
    expect(() => pickVersion([...w, { id: "7", name: "Web 2.4.0", released: false, archived: false }], "2.4.0")).toThrow(CaptainError);
    expect(() => pickVersion([w[1]!], "2.4.0")).toThrow(CaptainError);
  });
  it("writes never guess", () => {
    const w = [{ id: "9", name: "Mobile 2.4.0", released: false, archived: false }];
    expect(() => pickVersion(w, "2.4.0", true)).toThrow(/Versions: Mobile 2.4.0/);
    expect(pickVersion(w, "mobile 2.4.0", true).id).toBe("9");
  });
  it("defaults to the soonest unreleased", () => expect(pickVersion(v).id).toBe("3"));
  it("ignores archived versions", () => expect(() => pickVersion(v, "2.2")).toThrow(CaptainError));
  it("fails when nothing is open", () => expect(() => pickVersion([v[0]!])).toThrow(/no unreleased/));
});

describe("answers", () => {
  it("lists every reason with its link, verdict first", () => {
    const t = verdictText(result);
    expect(t.split("\n")[0]).toContain("not safe to ship");
    expect(t).toContain("No runbook (https://x/rel)");
    expect(t).toContain("PR open (https://x/M-1)");
  });
  it("blockers can skip amber", () => {
    expect(blockersOf(result, false).map((b) => b.key)).toEqual(["M-1"]);
    expect(blockersOf(result).map((b) => b.key)).toEqual(["M-1", "M-2"]);
  });
  it("release notes never hide open problems", () => {
    const n = releaseNotesDraft(result, "2026-12-01");
    expect(n).toContain("[M-3](https://x/M-3) Profile");
    expect(n).toContain("Open before release");
    expect(n).toContain("M-1");
    expect(n).toContain("No runbook");
  });
  it("comment carries the reasons", () => {
    expect(blockerComment(blockersOf(result)[0]!)).toContain("PR open (https://x/M-1)");
  });
  it("green release has no blockers", () => {
    const g = evaluateRelease({ id: "1", name: "g", url: "u", items: [], documents: [], policy: { preReleaseEnvironment: "staging", requireRunbook: false } });
    expect(blockersOf(g)).toEqual([]);
  });
});

describe("write payloads", () => {
  it("storage notes escape text and keep open items listed", () => {
    const r = { ...result, items: [{ ...result.items[0]!, summary: "Login <b>&" }, ...result.items.slice(1)] };
    const h = releaseNotesStorage(r, "2026-12-01");
    expect(h).toContain("Login &lt;b&gt;&amp;");
    expect(h).toContain("<h2>Open before release</h2>");
    expect(h).toContain('<a href="https://x/M-3">M-3</a>');
    expect(h).toContain("Planned release date: 2026-12-01");
    expect(h).not.toContain("<b>");
    expect(h).toContain("<li><a href=\"https://x/M-1\">M-1</a> Login &lt;b&gt;&amp;<ul><li>PR open</li></ul></li>");
  });
  it("comment body carries the marker and one link per reason", () => {
    const b = blockersOf(result, false)[0]!;
    const adf = blockerCommentAdf(b) as any;
    const text = JSON.stringify(adf);
    expect(text).toContain(COMMENT_MARKER);
    expect(text).toContain("https://x/M-1");
    expect(adf.content[1].content).toHaveLength(b.reasons.length);
  });
});

describe("issueStatus", () => {
  it("returns the item verdict with a fix for each reason", () => {
    const s = issueStatus(result, "M-1")!;
    expect(s.verdict).toBe("red");
    expect(s.versionName).toBe("Mobile 2.4.0");
    expect(s.reasons[0]).toMatchObject({ rule: "done-pr-not-merged", url: "https://x/M-1", fix: FIX_HINT["done-pr-not-merged"] });
  });
  it("a green item has no reasons", () => expect(issueStatus(result, "M-3")!.reasons).toEqual([]));
  it("an item outside the release is null", () => expect(issueStatus(result, "M-9")).toBeNull());
  it("every rule has a non-empty fix", () => {
    for (const v of Object.values(FIX_HINT)) expect(v.length).toBeGreaterThan(10);
  });
});

describe("validateTransition", () => {
  it("blocks a red item and says how to fix each red reason", () => {
    const c = validateTransition(issueStatus(result, "M-1"));
    expect(c.result).toBe(false);
    expect(c.errorMessage).toContain("M-1 is red in Mobile 2.4.0");
    expect(c.errorMessage).toContain("PR open");
    expect(c.errorMessage).toContain(FIX_HINT["done-pr-not-merged"]);
  });
  it("lets amber and green items through", () => {
    expect(validateTransition(issueStatus(result, "M-2")).result).toBe(true);
    expect(validateTransition(issueStatus(result, "M-3")).result).toBe(true);
  });
  it("never blocks when there is no evidence for the item", () => {
    expect(validateTransition(null).result).toBe(true);
    expect(validateTransition(issueStatus(result, "M-9")).result).toBe(true);
  });
});

describe("asIfDone", () => {
  it("makes an In Progress item with an open pull request red, as it would be once Done", () => {
    const open = wi("M-5", { status: "in_progress", statusName: "In Progress", pullRequests: [{ id: "p", title: "PR", url: "https://x/p", state: "open" }] });
    const before = evaluateRelease(rel([open]));
    expect(validateTransition(issueStatus(before, "M-5")).result).toBe(true);
    const after = evaluateRelease(asIfDone(rel([open]), "M-5"));
    const c = validateTransition(issueStatus(after, "M-5"));
    expect(c.result).toBe(false);
    expect(c.errorMessage).toContain("is not merged");
  });
  it("leaves other items and a merged item alone", () => {
    const merged = wi("M-6", { status: "in_progress" });
    const other = wi("M-7", { status: "in_progress", pullRequests: [{ id: "q", title: "PR", url: "https://x/q", state: "open" }] });
    const out = asIfDone(rel([merged, other]), "M-6");
    expect(out.items[1]?.status).toBe("in_progress");
    expect(validateTransition(issueStatus(evaluateRelease(out), "M-6")).result).toBe(true);
  });

  it("alerts only on items that turned red in this change, once a day", () => {
    const change = { since: "2026-11-24T02:30:00.000Z", scoreDelta: -15, verdictFrom: "amber", verdictTo: "red", items: [
      { key: "M-1", kind: "worse", from: "amber", to: "red", appeared: ["done-pr-not-merged"], cleared: [] },
      { key: "M-2", kind: "better", from: "red", to: "green", appeared: [], cleared: [] },
    ] } as any;
    expect(newlyRed(result, null)).toEqual([]);
    expect(newlyRed(result, change).map((b) => b.key)).toEqual(["M-1"]);
    expect(newlyRed(result, { ...change, items: [{ ...change.items[0], kind: "reasons" }] })).toEqual([]);
    const adf = alertCommentAdf(newlyRed(result, change)[0]!, "Mobile 2.4.0", "2026-11-25T08:00:00.000Z", change.since) as any;
    const text = JSON.stringify(adf);
    expect(alertMarker("2026-11-25T08:00:00.000Z")).toBe(`${ALERT_MARKER} 2026-11-25`);
    expect(text).toContain("Green Light alert 2026-11-25: M-1 turned red in Mobile 2.4.0 since the check at 2026-11-24 02:30 UTC");
    expect(text).toContain("https://x/M-1");
  });
});

describe("goNoGoText", () => {
  it("is NO-GO with the first fix per red item and the forecast", () => {
    const t = goNoGoText(result, { outlook: "will-miss", reason: "late" });
    expect(t).toMatch(/^NO-GO: Mobile 2.4.0/);
    expect(t).toContain("Fix first, M-1 Login: PR open");
    expect(t).toContain("1 amber item: M-2");
    expect(t).toContain("Forecast (will-miss): late");
  });
  it("is GO when green and on track", () => {
    const green: ReleaseResult = { ...result, verdict: "green", items: [result.items[2]!], releaseFindings: [], counts: { green: 1, amber: 0, red: 0 }, score: 100 };
    expect(goNoGoText(green, { outlook: "on-track", reason: "ok" })).toMatch(/^GO: /);
    expect(goNoGoText(green, { outlook: "will-miss", reason: "late" })).toMatch(/^GO, BUT AT RISK/);
  });
});

describe("untrusted action inputs", () => {
  it("accepts and normalises a project key", () => expect(cleanProjectKey(" mobl ")).toBe("MOBL"));
  it.each(["", "MOBL/../x", "A B", "M?x=1", "1ABC", "<script>"])("rejects project key %j", (k) => expect(() => cleanProjectKey(k)).toThrow(CaptainError));
  it("accepts space keys", () => { expect(cleanSpaceKey("ENG")).toBe("ENG"); expect(cleanSpaceKey("~712020abc")).toBe("~712020abc"); });
  it.each(["", "A&limit=1", "a b", "../x"])("rejects space key %j", (k) => expect(() => cleanSpaceKey(k)).toThrow(CaptainError));
});
