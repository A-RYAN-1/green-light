import { describe, expect, it } from "vitest";
import { evaluateRelease } from "../src/engine/index.js";
import { CaptainError, blockerComment, blockersOf, pickVersion, releaseNotesDraft, verdictText } from "../src/captain/captain.js";
import type { ReleaseResult } from "../src/engine/index.js";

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
