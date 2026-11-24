import { describe, expect, it } from "vitest";
import { evaluateRelease } from "../src/engine/index.js";
import { MAX_SNAPSHOTS, appendSnapshot, baselineAgo, changeSince, describeChange, snapshotOf, trendOf } from "../src/history/history.js";
import { item, release } from "./fixtures.js";

const snap = (items: ReturnType<typeof item>[], at: string) => snapshotOf(evaluateRelease(release(items)), at);
const failed = (key: string) => item(key, { builds: [{ id: `${key}-b`, name: "ci", url: "https://ci/x", state: "failed", updatedAt: "2026-11-10T10:00:00Z" }] });

describe("history", () => {
  it("has no change for the first check", () => expect(changeSince(undefined, snap([item("M-1")], "t1"))).toBeNull());

  it("reports an item that turned red with the rule that appeared", () => {
    const a = snap([item("M-1"), item("M-2")], "t1");
    const b = snap([failed("M-1"), item("M-2")], "t2");
    const c = changeSince(a, b)!;
    expect(c.items).toHaveLength(1);
    expect(c.items[0]).toMatchObject({ key: "M-1", kind: "worse", from: "green", to: "red", appeared: ["build-failed"] });
    expect(c.scoreDelta).toBeLessThan(0);
    expect(c.verdictTo).toBe("red");
  });

  it("reports a fixed item, an added item and a removed item", () => {
    const a = snap([failed("M-1"), item("M-3")], "t1");
    const b = snap([item("M-1"), item("M-2")], "t2");
    const kinds = Object.fromEntries(changeSince(a, b)!.items.map((c) => [c.key, c.kind]));
    expect(kinds).toEqual({ "M-1": "better", "M-2": "added", "M-3": "removed" });
  });

  it("reports nothing when the state is the same", () => {
    const a = snap([item("M-1")], "t1");
    expect(changeSince(a, snap([item("M-1")], "t2"))!.items).toEqual([]);
  });

  it("an unchanged check refreshes the last entry instead of growing the history", () => {
    const h = appendSnapshot([], snap([item("M-1")], "t1"));
    const h2 = appendSnapshot(h, snap([item("M-1")], "t2"));
    expect(h2).toHaveLength(1);
    expect(h2[0]!.checkedAt).toBe("t2");
    expect(appendSnapshot(h2, snap([failed("M-1")], "t3"))).toHaveLength(2);
  });

  it("keeps only the newest checks", () => {
    let h: ReturnType<typeof appendSnapshot> = [];
    for (let i = 0; i < MAX_SNAPSHOTS + 5; i++) h = appendSnapshot(h, snap(i % 2 ? [item("M-1")] : [failed("M-1")], `t${i}`));
    expect(h).toHaveLength(MAX_SNAPSHOTS);
    expect(h[h.length - 1]!.checkedAt).toBe(`t${MAX_SNAPSHOTS + 4}`);
  });

  it("reads the trend from the first to the last kept score", () => {
    const bad = snap([failed("M-1"), item("M-2")], "t1");
    const good = snap([item("M-1"), item("M-2")], "t2");
    expect(trendOf([bad, good])).toBe("up");
    expect(trendOf([good, bad])).toBe("down");
    expect(trendOf([good])).toBe("flat");
  });

  it("keeps when a state began while the same state is re-checked", () => {
    const h1 = appendSnapshot([], snap([item("M-1")], "2026-11-23T10:00:00.000Z"));
    const h2 = appendSnapshot(h1, snap([item("M-1")], "2026-11-24T10:00:00.000Z"));
    expect(h2).toHaveLength(1);
    expect(h2[0]!.since).toBe("2026-11-23T10:00:00.000Z");
    expect(h2[0]!.checkedAt).toBe("2026-11-24T10:00:00.000Z");
  });

  it("picks the state of 24 hours ago, or the oldest one flagged partial", () => {
    let h = appendSnapshot([], snap([item("M-1")], "2026-11-20T10:00:00.000Z"));
    h = appendSnapshot(h, snap([failed("M-1")], "2026-11-24T08:00:00.000Z"));
    const now = new Date("2026-11-24T12:00:00.000Z");
    const b = baselineAgo(h, now)!;
    expect(b.partial).toBe(false);
    expect(b.snapshot.verdict).toBe("green");
    const young = baselineAgo(h.slice(1), now)!;
    expect(young.partial).toBe(true);
    expect(baselineAgo([], now)).toBeUndefined();
  });

  it("says in one paragraph what changed since yesterday", () => {
    const a = snap([item("M-1"), item("M-2")], "2026-11-23T10:00:00.000Z");
    const b = snap([failed("M-1"), item("M-2")], "2026-11-24T10:00:00.000Z");
    const text = describeChange(changeSince(a, b)!);
    expect(text).toContain("Since 2026-11-23 10:00 UTC");
    expect(text).toContain("went from green to red");
    expect(text).toContain("M-1 green to red (new: build-failed)");
    expect(describeChange(changeSince(a, a)!, true)).toContain("Since the first check");
    expect(describeChange(changeSince(a, a)!)).toContain("No work item changed");
  });
});
