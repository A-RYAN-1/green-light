import type { ReleaseResult, Verdict } from "../engine/index.js";

/** A compact record of one check: enough to say what changed, small enough to keep many in KVS. */
export interface Snapshot {
  checkedAt: string;
  /** When this exact state was first seen; checkedAt keeps moving while the state stays the same. */
  since?: string;
  verdict: Verdict;
  score: number;
  counts: Record<Verdict, number>;
  /** Work item key to its verdict and the rules that fired. */
  items: Record<string, { v: Verdict; rules: string[] }>;
  releaseRules: string[];
}

export const MAX_SNAPSHOTS = 20;

const ORDER: Record<Verdict, number> = { green: 0, amber: 1, red: 2 };

export function snapshotOf(result: ReleaseResult, checkedAt: string): Snapshot {
  const items: Snapshot["items"] = {};
  for (const item of result.items) items[item.key] = { v: item.verdict, rules: [...new Set(item.findings.map((f) => f.rule))].sort() };
  return {
    checkedAt,
    verdict: result.verdict,
    score: result.score,
    counts: { ...result.counts },
    items,
    releaseRules: [...new Set(result.releaseFindings.map((f) => f.rule))].sort(),
  };
}

/** The state without the time: two checks with the same state are one history entry. */
function fingerprint(s: Snapshot): string {
  return JSON.stringify([s.verdict, s.score, s.items, s.releaseRules]);
}

/** Append a snapshot; an unchanged state only refreshes the last entry's time. Keeps the newest MAX_SNAPSHOTS. */
export function appendSnapshot(history: Snapshot[], next: Snapshot, max = MAX_SNAPSHOTS): Snapshot[] {
  const last = history[history.length - 1];
  const same = last !== undefined && fingerprint(last) === fingerprint(next);
  const base = same ? history.slice(0, -1) : history;
  const kept: Snapshot = same ? { ...next, since: last!.since ?? last!.checkedAt } : { ...next, since: next.since ?? next.checkedAt };
  return [...base, kept].slice(-max);
}

export interface ItemChange {
  key: string;
  kind: "worse" | "better" | "added" | "removed" | "reasons";
  from?: Verdict;
  to?: Verdict;
  /** Rules that appeared and cleared, for a plain line. */
  appeared: string[];
  cleared: string[];
}

export interface Change {
  since: string;
  scoreDelta: number;
  verdictFrom: Verdict;
  verdictTo: Verdict;
  items: ItemChange[];
}

const diff = (a: string[], b: string[]) => a.filter((x) => !b.includes(x));

/** What changed from the previous check to this one. Null when there is no previous check. */
export function changeSince(prev: Snapshot | undefined, curr: Snapshot): Change | null {
  if (!prev) return null;
  const items: ItemChange[] = [];
  for (const key of Object.keys(curr.items).sort()) {
    const now = curr.items[key]!;
    const before = prev.items[key];
    if (!before) {
      items.push({ key, kind: "added", to: now.v, appeared: now.rules, cleared: [] });
      continue;
    }
    const appeared = diff(now.rules, before.rules);
    const cleared = diff(before.rules, now.rules);
    if (now.v !== before.v) items.push({ key, kind: ORDER[now.v] > ORDER[before.v] ? "worse" : "better", from: before.v, to: now.v, appeared, cleared });
    else if (appeared.length || cleared.length) items.push({ key, kind: "reasons", from: before.v, to: now.v, appeared, cleared });
  }
  for (const key of Object.keys(prev.items).sort()) {
    if (!curr.items[key]) items.push({ key, kind: "removed", from: prev.items[key]!.v, appeared: [], cleared: prev.items[key]!.rules });
  }
  return { since: prev.checkedAt, scoreDelta: curr.score - prev.score, verdictFrom: prev.verdict, verdictTo: curr.verdict, items };
}

export type Trend = "up" | "down" | "flat";

/** Direction of the score over the stored checks, first to last. */
export function trendOf(history: Snapshot[]): Trend {
  if (history.length < 2) return "flat";
  const d = history[history.length - 1]!.score - history[0]!.score;
  return d > 0 ? "up" : d < 0 ? "down" : "flat";
}

/**
 * The state as it was `hours` ago: the newest entry whose state began at or before the cutoff. When every
 * entry began later (the app is younger than the window), the oldest entry, flagged as partial.
 */
export function baselineAgo(history: Snapshot[], now: Date, hours = 24): { snapshot: Snapshot; partial: boolean } | undefined {
  if (history.length === 0) return undefined;
  const cutoff = now.getTime() - hours * 3_600_000;
  let found: Snapshot | undefined;
  for (const s of history) if (Date.parse(s.since ?? s.checkedAt) <= cutoff) found = s;
  return found ? { snapshot: found, partial: false } : { snapshot: history[0]!, partial: true };
}

/** One plain paragraph for chat or a page: what got worse, what got better, nothing hidden. */
export function describeChange(change: Change, partial = false): string {
  const when = change.since.slice(0, 16).replace("T", " ") + " UTC";
  const head = partial ? `Since the first check (${when})` : `Since ${when}`;
  const verdict = change.verdictFrom === change.verdictTo ? `the verdict is still ${change.verdictTo}` : `the verdict went from ${change.verdictFrom} to ${change.verdictTo}`;
  const score = change.scoreDelta === 0 ? "score unchanged" : `score ${change.scoreDelta > 0 ? "up" : "down"} ${Math.abs(change.scoreDelta)}`;
  const lines = change.items.map((i) => {
    switch (i.kind) {
      case "worse":
      case "better":
        return `${i.key} ${i.from} to ${i.to}${i.appeared.length ? ` (new: ${i.appeared.join(", ")})` : ""}${i.cleared.length ? ` (cleared: ${i.cleared.join(", ")})` : ""}`;
      case "added":
        return `${i.key} joined the release as ${i.to}`;
      case "removed":
        return `${i.key} left the release`;
      default:
        return `${i.key} stays ${i.to} for different reasons${i.appeared.length ? ` (new: ${i.appeared.join(", ")})` : ""}${i.cleared.length ? ` (cleared: ${i.cleared.join(", ")})` : ""}`;
    }
  });
  return `${head}: ${verdict}, ${score}.${lines.length ? ` ${lines.join("; ")}.` : " No work item changed."}`;
}
