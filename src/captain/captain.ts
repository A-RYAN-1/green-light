import type { Change } from "../history/history.js";
// Release Captain: turns an engine result into the answers a Rovo agent gives.
// Pure functions only; the Forge handlers load evidence and call these.
import type { Finding, ItemResult, Release, ReleaseResult, RuleId, Verdict } from "../engine/index.js";

export interface VersionRef {
  id: string;
  name: string;
  released: boolean;
  archived: boolean;
  releaseDate?: string | null;
}

export class CaptainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CaptainError";
  }
}

/** Pick the version asked for by name; with no name, the unreleased one due soonest. */
/** Rovo action inputs are untrusted text: accept only the shapes Jira and Confluence use before they reach a URL. */
export function cleanProjectKey(input: unknown): string {
  const key = String(input ?? "").trim().toUpperCase();
  if (!key) throw new CaptainError("Which Jira project key should I check?");
  if (!/^[A-Z][A-Z0-9_]{1,99}$/.test(key)) throw new CaptainError(`"${key.slice(0, 40)}" is not a Jira project key (letters, digits and underscore).`);
  return key;
}

export function cleanSpaceKey(input: unknown): string {
  const key = String(input ?? "").trim();
  if (!key) throw new CaptainError("Which Confluence space key should the release notes go into?");
  if (!/^[A-Za-z0-9~_-]{1,255}$/.test(key)) throw new CaptainError(`"${key.slice(0, 40)}" is not a Confluence space key.`);
  return key;
}

export function pickVersion(versions: VersionRef[], name?: string, exact = false): VersionRef {
  const live = versions.filter((v) => !v.archived);
  const wanted = name?.trim();
  if (wanted) {
    const w = wanted.toLowerCase();
    // Reads only: Rovo often drops the prefix ("2.4.0" for "Mobile 2.4.0"), so accept the one version ending with it.
    // Writes pass exact: true and never guess.
    const ending = exact ? [] : live.filter((v) => v.name.toLowerCase().endsWith(w));
    const hit = live.find((v) => v.name.toLowerCase() === w) ?? (ending.length === 1 ? ending[0] : undefined);
    if (!hit) {
      const names = live.map((v) => v.name).join(", ") || "none";
      throw new CaptainError(`No version named "${wanted}" in this project. Versions: ${names}.`);
    }
    return hit;
  }
  const open = live.filter((v) => !v.released);
  if (open.length === 0) throw new CaptainError("This project has no unreleased version to check.");
  open.sort((a, b) => (a.releaseDate ?? "9999-12-31").localeCompare(b.releaseDate ?? "9999-12-31") || a.name.localeCompare(b.name));
  return open[0]!;
}

export interface Blocker {
  key: string;
  summary: string;
  url: string;
  verdict: Verdict;
  reasons: { message: string; url: string; severity: Finding["severity"] }[];
}

function blockerOf(item: ItemResult): Blocker {
  return {
    key: item.key,
    summary: item.summary,
    url: item.url,
    verdict: item.verdict,
    reasons: item.findings.map((f) => ({ message: f.message, url: f.url, severity: f.severity })),
  };
}

/** Items that are not green, red first (the engine already orders them). */
export function blockersOf(result: ReleaseResult, includeAmber = true): Blocker[] {
  return result.items
    .filter((i) => i.verdict === "red" || (includeAmber && i.verdict === "amber"))
    .map(blockerOf);
}

const WORD: Record<Verdict, string> = { green: "safe to ship", amber: "shippable with warnings", red: "not safe to ship" };

/** The answer to "is it safe?": verdict first, then every reason with its link. */
export function verdictText(result: ReleaseResult): string {
  const { counts } = result;
  const lines = [
    `${result.name} is ${WORD[result.verdict]} (${result.verdict}). Score ${result.score}: ${counts.green} green, ${counts.amber} amber, ${counts.red} red of ${result.items.length} items.`,
  ];
  for (const f of result.releaseFindings) {
    lines.push(`- Release: ${f.message} (${f.url})`);
  }
  for (const b of blockersOf(result)) {
    lines.push(`- ${b.key} ${b.summary} [${b.verdict}]`);
    for (const r of b.reasons) lines.push(`  - ${r.message} (${r.url})`);
  }
  if (result.verdict === "green") lines.push("No blockers found.");
  return lines.join("\n");
}

/** GL-20: one go or no-go answer. Red items stop the release (no-go); amber and a missed forecast are named, never hidden. Each item gets its first fix. */
export function goNoGoText(result: ReleaseResult, forecast?: { outlook: string; reason: string } | null): string {
  const reds = blockersOf(result, false);
  const ambers = blockersOf(result).filter((b) => b.verdict === "amber");
  const late = forecast && (forecast.outlook === "will-miss" || forecast.outlook === "overdue");
  const nogo = result.verdict === "red" || result.releaseFindings.some((f) => f.severity === "red");
  const head = nogo ? "NO-GO" : late ? "GO, BUT AT RISK" : "GO";
  const lines = [`${head}: ${result.name} is ${WORD[result.verdict]} (score ${result.score}).`];
  for (const f of result.releaseFindings) lines.push(`- Release: ${f.message}`);
  for (const b of reds) lines.push(`- Fix first, ${b.key} ${b.summary}: ${b.reasons[0] ? `${b.reasons[0].message}` : "red"}`);
  if (ambers.length > 0) lines.push(`- ${ambers.length} amber item${ambers.length === 1 ? "" : "s"}: ${ambers.map((b) => b.key).join(", ")}`);
  if (forecast) lines.push(`Forecast (${forecast.outlook}): ${forecast.reason}`);
  if (reds.length > 0) lines.push("Say \"comment on the blockers\" and I will ask the owner of each red item to resolve it.");
  return lines.join("\n");
}

/** Markdown release notes from what the evidence shows; open problems are listed, never hidden. */
export function releaseNotesDraft(result: ReleaseResult, releaseDate?: string | null): string {
  const out: string[] = [`# ${result.name} release notes (draft)`, ""];
  if (releaseDate) out.push(`Planned release date: ${releaseDate}`, "");
  const shipped = result.items.filter((i) => i.verdict === "green");
  const open = result.items.filter((i) => i.verdict !== "green");
  out.push("## Included", "");
  if (shipped.length === 0) out.push("Nothing is verified yet.");
  for (const i of shipped) out.push(`- [${i.key}](${i.url}) ${i.summary}`);
  if (open.length > 0 || result.releaseFindings.length > 0) {
    out.push("", "## Open before release", "");
    for (const f of result.releaseFindings) out.push(`- ${f.message}`);
    for (const i of open) {
      out.push(`- [${i.key}](${i.url}) ${i.summary}: ${i.findings.map((f) => f.message).join("; ")}`);
    }
  }
  out.push("", `Verdict at drafting time: ${result.verdict}, score ${result.score}.`);
  return out.join("\n");
}

/** Text for a Jira comment asking the owner to resolve a blocker. */
export function blockerComment(b: Blocker): string {
  const reasons = b.reasons.map((r) => `- ${r.message} (${r.url})`).join("\n");
  return `Green Light found this item blocking the release:\n${reasons}`;
}

export const COMMENT_MARKER = "Green Light found this item blocking the release";

/** GL-17: the start of every alert comment; the UTC day follows, so one item is alerted at most once a day. */
export const ALERT_MARKER = "Green Light alert";

export function alertMarker(checkedAt: string): string {
  return `${ALERT_MARKER} ${checkedAt.slice(0, 10)}`;
}

/** Blockers that turned red (or joined the release red) in this change. Red items that were already red are not alerted again. */
export function newlyRed(result: ReleaseResult, change: Change | null): Blocker[] {
  if (!change) return [];
  const keys = new Set(change.items.filter((i) => i.to === "red" && (i.kind === "worse" || i.kind === "added")).map((i) => i.key));
  return blockersOf(result, false).filter((b) => keys.has(b.key));
}

/** The comment the app leaves on an item that just turned red: what changed and every reason with its evidence link. */
export function alertCommentAdf(b: Blocker, version: string, checkedAt: string, since: string): object {
  const items = b.reasons.map((r) => ({
    type: "listItem",
    content: [{ type: "paragraph", content: [{ type: "text", text: `${r.message} ` }, { type: "text", text: "evidence", marks: [{ type: "link", attrs: { href: r.url } }] }] }],
  }));
  return {
    type: "doc",
    version: 1,
    content: [
      { type: "paragraph", content: [{ type: "text", text: `${alertMarker(checkedAt)}: ${b.key} turned red in ${version} since the check at ${since.slice(0, 16).replace("T", " ")} UTC.` }] },
      { type: "bulletList", content: items },
    ],
  };
}

function esc(t: string): string {
  return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Release notes as Confluence storage format (same content as releaseNotesDraft). Open problems stay in. */
export function releaseNotesStorage(result: ReleaseResult, releaseDate?: string | null): string {
  const link = (i: ItemResult) => `<a href="${esc(i.url)}">${esc(i.key)}</a> ${esc(i.summary)}`;
  const shipped = result.items.filter((i) => i.verdict === "green");
  const open = result.items.filter((i) => i.verdict !== "green");
  const out: string[] = [];
  if (releaseDate) out.push(`<p>Planned release date: ${esc(releaseDate)}</p>`);
  out.push("<h2>Included</h2>");
  out.push(shipped.length === 0 ? "<p>Nothing is verified yet.</p>" : `<ul>${shipped.map((i) => `<li>${link(i)}</li>`).join("")}</ul>`);
  if (open.length > 0 || result.releaseFindings.length > 0) {
    out.push("<h2>Open before release</h2><ul>");
    for (const f of result.releaseFindings) out.push(`<li>${esc(f.message)}</li>`);
    for (const i of open) {
      const reasons = i.findings.map((f) => `<li>${esc(f.message)}</li>`).join("");
      out.push(`<li>${link(i)}${reasons ? `<ul>${reasons}</ul>` : ""}</li>`);
    }
    out.push("</ul>");
  }
  out.push(`<p>Verdict at drafting time: ${esc(result.verdict)}, score ${result.score}.</p>`);
  return out.join("");
}

/** Jira comment body (Atlassian document format) for a blocker, with a link to each piece of evidence. */
export function blockerCommentAdf(b: Blocker): object {
  const items = b.reasons.map((r) => ({
    type: "listItem",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: `${r.message} ` },
          { type: "text", text: "evidence", marks: [{ type: "link", attrs: { href: r.url } }] },
        ],
      },
    ],
  }));
  return {
    type: "doc",
    version: 1,
    content: [
      { type: "paragraph", content: [{ type: "text", text: `${COMMENT_MARKER}:` }] },
      { type: "bulletList", content: items },
    ],
  };
}

/** What to do next for each rule, so the issue panel says how to turn a reason green. */
export const FIX_HINT: Record<RuleId, string> = {
  "done-pr-not-merged": "Merge the linked pull request, or move the item back from Done.",
  "done-no-code": "Link the pull request or commit that delivered it (put the issue key in the branch name or PR title).",
  "merged-not-done": "The code is merged: move the item to Done.",
  "build-failed": "Fix the failing build and re-run it.",
  "build-running": "Wait for the build to finish.",
  "not-deployed": "Deploy it to the pre-release environment.",
  "deployment-failed": "Fix the failed deployment and deploy again.",
  "owner-away": "Hand the item to someone who is available before the release date.",
  "no-runbook": "Link a runbook page to the release or to this item.",
  "evidence-unreadable": "Jira could not return the evidence; reload, or check the GitHub for Atlassian connection.",
  "not-done": "Finish the item or move it to a later release.",
  "empty-release": "Add work items to the release.",
};

export interface IssueStatus {
  key: string;
  versionName: string;
  verdict: Verdict;
  score: number;
  reasons: { rule: RuleId; message: string; url: string; severity: Finding["severity"]; fix: string }[];
}

/** The verdict of one work item inside a release result, with a fix for each reason; null when the item is not in it. */
export function issueStatus(result: ReleaseResult, key: string): IssueStatus | null {
  const item = result.items.find((i) => i.key === key);
  if (!item) return null;
  return {
    key: item.key,
    versionName: result.name,
    verdict: item.verdict,
    score: result.score,
    reasons: item.findings.map((f) => ({ rule: f.rule, message: f.message, url: f.url, severity: f.severity, fix: FIX_HINT[f.rule] })),
  };
}

export interface TransitionCheck {
  result: boolean;
  errorMessage?: string;
}

/** GL-14: the workflow validator. A red item cannot move to Done; amber and green pass. No evidence (null) never blocks. */
export function validateTransition(status: IssueStatus | null): TransitionCheck {
  if (!status) return { result: true };
  const red = status.reasons.filter((r) => r.severity === "red");
  if (red.length === 0) return { result: true };
  const lines = red.map((r) => `${r.message}. ${r.fix}`);
  return { result: false, errorMessage: `Green Light: ${status.key} is red in ${status.versionName}. ${lines.join(" ")}` };
}

/**
 * The validator runs before the move, so the item still has its old status and the Done rules
 * (Done with code not merged) cannot fire. Judge the release as if the item were already Done.
 */
export function asIfDone(release: Release, key: string): Release {
  return { ...release, items: release.items.map((i) => (i.key === key ? { ...i, status: "done" as const, statusName: "Done" } : i)) };
}
