// Release Captain: turns an engine result into the answers a Rovo agent gives.
// Pure functions only; the Forge handlers load evidence and call these.
import type { Finding, ItemResult, ReleaseResult, Verdict } from "../engine/index.js";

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
