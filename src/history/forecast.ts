import type { Verdict } from "../engine/index.js";
import type { Snapshot } from "./history.js";

export type Outlook = "ready" | "on-track" | "at-risk" | "will-miss" | "overdue" | "no-history";

export interface Flipper {
  key: string;
  /** How many times the verdict changed between kept checks. */
  flips: number;
}

export interface OpenItem {
  key: string;
  verdict: Verdict;
  rules: string[];
  /** When the item was first seen not green, within the kept checks. */
  openSince: string;
}

export interface Forecast {
  outlook: Outlook;
  /** Whole days from now to the release date; negative when it has passed; null without a date. */
  daysLeft: number | null;
  openCount: number;
  /** Items cleared per day over the kept checks; null when the history is too short to say. */
  clearPerDay: number | null;
  /** YYYY-MM-DD when the open items would all be clear at that pace; null when no pace. */
  estimatedClear: string | null;
  flippers: Flipper[];
  open: OpenItem[];
  /** One plain sentence: the answer and the reason. */
  reason: string;
}

const DAY = 86_400_000;
/** Shorter than this between the first and last kept check says nothing about pace. */
const MIN_SPAN_MS = 6 * 3_600_000;

const openCountOf = (s: Snapshot) => s.counts.red + s.counts.amber;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const startOf = (s: Snapshot) => Date.parse(s.since ?? s.checkedAt);

/**
 * Will the release be green by its date? Read from the kept checks only: how fast open items (red or amber)
 * were cleared, which items keep flipping, and what has stayed open the longest. No model, no guess beyond
 * a straight line, and it says "no-history" rather than invent a pace.
 */
export function forecastRelease(history: Snapshot[], now: Date, releaseDate?: string | null): Forecast {
  const last = history[history.length - 1];
  const daysLeft = releaseDate ? Math.round((Date.parse(`${releaseDate}T00:00:00Z`) - Date.parse(`${day(now.getTime())}T00:00:00Z`)) / DAY) : null;
  if (!last) {
    return { outlook: "no-history", daysLeft, openCount: 0, clearPerDay: null, estimatedClear: null, flippers: [], open: [], reason: "No check has been kept for this release yet." };
  }

  const open: OpenItem[] = [];
  for (const [key, now_] of Object.entries(last.items)) {
    if (now_.v === "green") continue;
    let since = last.since ?? last.checkedAt;
    for (let i = history.length - 1; i >= 0; i--) {
      const was = history[i]!.items[key];
      if (!was || was.v === "green") break;
      since = history[i]!.since ?? history[i]!.checkedAt;
    }
    open.push({ key, verdict: now_.v, rules: now_.rules, openSince: since });
  }
  open.sort((a, b) => (a.verdict === b.verdict ? a.openSince.localeCompare(b.openSince) : a.verdict === "red" ? -1 : 1) || a.key.localeCompare(b.key));

  const flips = new Map<string, number>();
  for (let i = 1; i < history.length; i++) {
    for (const [key, cur] of Object.entries(history[i]!.items)) {
      const prev = history[i - 1]!.items[key];
      if (prev && prev.v !== cur.v) flips.set(key, (flips.get(key) ?? 0) + 1);
    }
  }
  const flippers = [...flips].filter(([, n]) => n >= 2).map(([key, n]) => ({ key, flips: n })).sort((a, b) => b.flips - a.flips || a.key.localeCompare(b.key));

  const first = history[0]!;
  const spanMs = Date.parse(last.checkedAt) - startOf(first);
  const openCount = openCountOf(last);
  const clearPerDay = history.length >= 2 && spanMs >= MIN_SPAN_MS ? (openCountOf(first) - openCount) / (spanMs / DAY) : null;
  const estimatedClear = openCount > 0 && clearPerDay !== null && clearPerDay > 0 ? day(now.getTime() + Math.ceil((openCount / clearPerDay) * DAY)) : null;

  const base = { daysLeft, openCount, clearPerDay: clearPerDay === null ? null : Math.round(clearPerDay * 100) / 100, estimatedClear, flippers, open };
  const flipNote = flippers.length ? ` ${flippers.map((f) => f.key).join(", ")} keep${flippers.length === 1 ? "s" : ""} flipping.` : "";

  if (openCount === 0 && last.verdict === "green") return { ...base, outlook: "ready", reason: `Every item is green now.${flipNote}` };
  if (daysLeft !== null && daysLeft < 0) return { ...base, outlook: "overdue", reason: `The release date passed ${-daysLeft} day${daysLeft === -1 ? "" : "s"} ago and ${openCount} item${openCount === 1 ? " is" : "s are"} still open.${flipNote}` };
  if (clearPerDay === null) {
    return { ...base, outlook: "no-history", reason: `${openCount} item${openCount === 1 ? " is" : "s are"} open, and the kept checks are too few or too close together to give a pace.${flipNote}` };
  }
  if (clearPerDay <= 0) {
    return { ...base, outlook: daysLeft === null ? "at-risk" : "will-miss", reason: `${openCount} item${openCount === 1 ? " is" : "s are"} open and none were cleared over the kept checks.${flipNote}` };
  }
  const pace = `${openCount} open at ${base.clearPerDay} cleared a day, clear by ${estimatedClear}`;
  if (daysLeft === null) return { ...base, outlook: "at-risk", reason: `${pace}; the release has no date to compare with.${flipNote}` };
  const late = estimatedClear! > (releaseDate as string);
  if (late) return { ...base, outlook: "will-miss", reason: `${pace}, after the release date ${releaseDate}.${flipNote}` };
  const tight = Date.parse(`${estimatedClear}T00:00:00Z`) >= Date.parse(`${releaseDate}T00:00:00Z`) - DAY;
  return { ...base, outlook: tight || flippers.length > 0 ? "at-risk" : "on-track", reason: `${pace}, ${tight ? "within a day of" : "before"} the release date ${releaseDate}.${flipNote}` };
}
