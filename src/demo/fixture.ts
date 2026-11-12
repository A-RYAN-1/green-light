// The synthetic Mobile 2.4.0 release, in one place. scripts/seed-demo.mjs creates the Jira items
// from it; the demo evidence reader (src/sources/demo-reader.ts) serves its pull requests, builds
// and deployments when Teamwork Graph has none for an item. Everything here is made up and is
// always shown labelled as synthetic.

export const DEMO_LABEL = "green-light-demo";
export const DEMO_DOC = "https://github.com/A-RYAN-1/green-light/blob/main/docs/demo.md";

export type DemoPrState = "OPEN" | "MERGED" | "DECLINED" | "DRAFT";
export type DemoBuildState = "successful" | "failed" | "in_progress";
export type DemoDeployState = "successful" | "failed" | "rolled_back" | "in_progress";
export type DemoEnv = "development" | "testing" | "staging" | "production";

export interface DemoItem {
  /** Seed id; the Jira item carries the label gl-seed-<id>. */
  id: string;
  summary: string;
  status: "Done" | "In Progress" | "To Do";
  runbook?: boolean;
  pr?: { state: DemoPrState; title: string };
  builds?: Array<{ state: DemoBuildState; at: string }>;
  deployments?: Array<{ env: DemoEnv; state: DemoDeployState; at: string }>;
}

const day = (d: number, h: number) => `2026-11-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:00:00Z`;

// One item per rule the page has to show; g is the only green one.
export const DEMO_ITEMS: readonly DemoItem[] = [
  { id: "a", summary: "Offline cart sync", status: "Done", runbook: true,
    pr: { state: "MERGED", title: "Sync cart edits made offline" },
    builds: [{ state: "successful", at: day(9, 10) }],
    deployments: [{ env: "testing", state: "successful", at: day(9, 12) }, { env: "staging", state: "successful", at: day(10, 9) }] },
  { id: "b", summary: "Biometric login on Android 15", status: "Done",
    pr: { state: "OPEN", title: "Use the new biometric prompt API" },
    builds: [{ state: "successful", at: day(10, 11) }] },
  { id: "c", summary: "Push notification deep links", status: "In Progress",
    pr: { state: "MERGED", title: "Route notification taps to the right screen" },
    builds: [{ state: "successful", at: day(8, 9) }, { state: "failed", at: day(11, 15) }] },
  { id: "d", summary: "Dark mode for settings screens", status: "Done",
    pr: { state: "MERGED", title: "Theme tokens for settings" },
    builds: [{ state: "successful", at: day(9, 16) }],
    deployments: [{ env: "testing", state: "successful", at: day(10, 8) }, { env: "staging", state: "failed", at: day(11, 10) }] },
  { id: "e", summary: "Faster cold start on low-memory phones", status: "Done",
    pr: { state: "MERGED", title: "Defer image cache warm-up" },
    builds: [{ state: "in_progress", at: day(12, 9) }] },
  { id: "f", summary: "Refresh app store screenshots", status: "Done" },
  { id: "g", summary: "Accessibility labels on checkout", status: "Done",
    pr: { state: "MERGED", title: "Label every checkout control" },
    builds: [{ state: "successful", at: day(10, 14) }],
    deployments: [{ env: "staging", state: "successful", at: day(11, 9) }] },
];

/** Anchor in docs/demo.md for one piece of synthetic evidence (GitHub heading ids). */
export function demoAnchor(kind: "pr" | "build" | "deploy", key: string, suffix?: string | number): string {
  const tail = suffix === undefined ? "" : `-${String(suffix).toLowerCase()}`;
  return `${DEMO_DOC}#${kind}-${key.toLowerCase()}${tail}`;
}
