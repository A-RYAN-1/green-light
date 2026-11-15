// Bitbucket merge check: pure logic. Names the Jira issues in a pull request
// (branch name, title) and decides whether the merge is allowed from their verdicts.
import type { ItemResult, Verdict } from "../engine/index.js";

const KEY = /\b[A-Z][A-Z0-9]{1,9}-\d+\b/g;

/** Distinct Jira issue keys in the given texts, in order of first appearance. Branch names are matched case-insensitively. */
export function issueKeysIn(...texts: (string | undefined)[]): string[] {
  const seen = new Set<string>();
  for (const t of texts) {
    if (!t) continue;
    for (const m of t.toUpperCase().matchAll(KEY)) seen.add(m[0]);
  }
  return [...seen];
}

export interface MergeDecision {
  /** True when the merge may go ahead. */
  allowed: boolean;
  verdict: Verdict;
  /** One line for the Bitbucket check message. */
  message: string;
  /** Evidence links of every reason, deduplicated. */
  links: string[];
  /** Keys named in the branch that Jira did not return. */
  unknownKeys: string[];
}

const RANK: Record<Verdict, number> = { green: 0, amber: 1, red: 2 };

/** Red blocks the merge; amber and green allow it; no readable issue is amber, never a silent pass. */
export function mergeDecision(keys: string[], results: ItemResult[]): MergeDecision {
  const byKey = new Map(results.map((r) => [r.key, r]));
  const found = keys.map((k) => byKey.get(k)).filter((r): r is ItemResult => !!r);
  const unknownKeys = keys.filter((k) => !byKey.has(k));
  if (keys.length === 0) {
    return { allowed: true, verdict: "amber", message: "No Jira issue key in the branch name or title, so there is no evidence to check.", links: [], unknownKeys };
  }
  if (found.length === 0) {
    return { allowed: true, verdict: "amber", message: `Jira returned none of ${keys.join(", ")}, so nothing was checked.`, links: [], unknownKeys };
  }
  const verdict = found.reduce<Verdict>((v, r) => (RANK[r.verdict] > RANK[v] ? r.verdict : v), "green");
  const blocking = found.filter((r) => r.verdict === "red");
  const links = [...new Set(found.flatMap((r) => r.findings.filter((f) => f.severity === "red" || verdict !== "red").map((f) => f.url)))];
  const reasons = (blocking.length ? blocking : found).flatMap((r) => r.findings.map((f) => `${r.key}: ${f.message}`));
  const message =
    verdict === "red"
      ? `Blocked: ${blocking.map((r) => r.key).join(", ")} not safe to ship. ${reasons.join("; ")}`
      : verdict === "amber"
        ? `Allowed with warnings. ${reasons.join("; ")}`
        : `${found.map((r) => r.key).join(", ")} safe to ship.`;
  return { allowed: verdict !== "red", verdict, message, links, unknownKeys };
}
