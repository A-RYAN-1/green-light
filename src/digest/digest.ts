// GL-15: the release digest. Pure rendering of a release's kept history into a Confluence page body.
import type { ReleaseResult, Verdict } from "../engine/index.js";
import type { Change, Snapshot } from "../history/history.js";
import { blockersOf } from "../captain/captain.js";

function esc(t: string): string {
  return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const WORD: Record<Verdict, string> = { green: "Safe to ship", amber: "Shippable with warnings", red: "Not safe to ship" };

function changeLine(c: Change["items"][number]): string {
  const verb = { worse: "got worse", better: "got better", added: "joined the release", removed: "left the release", reasons: "changed reasons" }[c.kind];
  const move = c.from && c.to && c.from !== c.to ? ` (${c.from} to ${c.to})` : "";
  const rules = [...c.appeared.map((r) => `+${r}`), ...c.cleared.map((r) => `-${r}`)].join(", ");
  return `${c.key} ${verb}${move}${rules ? `: ${rules}` : ""}`;
}

/** The page title is fixed per release so the daily run finds and updates the same page. */
export function digestTitle(versionName: string): string {
  return `${versionName} release digest`;
}

const MAX_CHECKS = 7;

/** 2026-11-24T02:30:01.665Z -> 2026-11-24 02:30 UTC; anything else is shown as given. */
export function shortTime(iso: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(iso);
  return m ? `${m[1]} ${m[2]} UTC` : iso;
}

/** Page body: today's verdict and blockers, what changed since the last check, then the kept checks newest first. */
export function digestStorage(result: ReleaseResult, history: Snapshot[], change: Change | null, releaseDate?: string | null): string {
  const out: string[] = [];
  out.push(`<h2>${esc(WORD[result.verdict])} (${esc(result.verdict)}, score ${result.score})</h2>`);
  const c = result.counts;
  out.push(`<p>${c.green} green, ${c.amber} amber, ${c.red} red of ${result.items.length} items.${releaseDate ? ` Planned release date: ${esc(releaseDate)}.` : ""}</p>`);
  const blockers = blockersOf(result);
  if (blockers.length > 0 || result.releaseFindings.length > 0) {
    out.push("<h3>Open before release</h3><ul>");
    for (const f of result.releaseFindings) out.push(`<li>${esc(f.message)}</li>`);
    for (const b of blockers) {
      out.push(`<li><a href="${esc(b.url)}">${esc(b.key)}</a> ${esc(b.summary)} [${esc(b.verdict)}]<ul>${b.reasons.map((r) => `<li>${esc(r.message)}</li>`).join("")}</ul></li>`);
    }
    out.push("</ul>");
  }
  out.push("<h3>Since the previous check</h3>");
  if (!change) out.push("<p>First check, nothing to compare.</p>");
  else if (change.items.length === 0 && change.scoreDelta === 0) out.push("<p>No change.</p>");
  else {
    const d = change.scoreDelta;
    out.push(`<p>Score ${d >= 0 ? "+" : ""}${d}, verdict ${esc(change.verdictFrom)} to ${esc(change.verdictTo)}.</p>`);
    if (change.items.length > 0) out.push(`<ul>${change.items.map((i) => `<li>${esc(changeLine(i))}</li>`).join("")}</ul>`);
  }
  out.push("<h3>Checks</h3><table><tbody><tr><th>Checked</th><th>Verdict</th><th>Score</th><th>Red</th><th>Amber</th><th>Green</th></tr>");
  for (const s of [...history].reverse().slice(0, MAX_CHECKS)) {
    out.push(`<tr><td>${esc(shortTime(s.checkedAt))}</td><td>${esc(s.verdict)}</td><td>${s.score}</td><td>${s.counts.red}</td><td>${s.counts.amber}</td><td>${s.counts.green}</td></tr>`);
  }
  out.push("</tbody></table><p>Written by Green Light once a day from the kept checks of this release (newest 7 shown).</p>");
  return out.join("");
}
