import type { Finding, ItemResult, Release, ReleaseResult, Verdict } from "./model.js";
import { itemFindings, releaseFindings } from "./rules.js";

const RANK: Record<Verdict, number> = { green: 0, amber: 1, red: 2 };

export function verdictOf(findings: Finding[]): Verdict {
  let v: Verdict = "green";
  for (const f of findings) {
    if (RANK[f.severity] > RANK[v]) v = f.severity;
  }
  return v;
}

function worst(a: Verdict, b: Verdict): Verdict {
  return RANK[a] >= RANK[b] ? a : b;
}

/** Stable order: severity, rule, item key, message. */
function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort(
    (x, y) =>
      RANK[y.severity] - RANK[x.severity] ||
      x.rule.localeCompare(y.rule) ||
      (x.itemKey ?? "").localeCompare(y.itemKey ?? "") ||
      x.message.localeCompare(y.message),
  );
}

export function evaluateRelease(release: Release): ReleaseResult {
  const items: ItemResult[] = release.items.map((item) => {
    const findings = sortFindings(itemFindings(item, release));
    return {
      key: item.key,
      summary: item.summary,
      url: item.url,
      verdict: verdictOf(findings),
      findings,
      ...(item.evidenceOrigin ? { evidenceOrigin: item.evidenceOrigin } : {}),
    };
  });

  items.sort((a, b) => RANK[b.verdict] - RANK[a.verdict] || a.key.localeCompare(b.key));

  const relFindings = sortFindings(releaseFindings(release));
  const counts: Record<Verdict, number> = { green: 0, amber: 0, red: 0 };
  let verdict = verdictOf(relFindings);
  for (const i of items) {
    counts[i.verdict] += 1;
    verdict = worst(verdict, i.verdict);
  }

  const score = items.length === 0 ? 0 : Math.floor((counts.green * 100) / items.length);

  const origins = [...new Set(release.items.flatMap((i) => (i.evidenceOrigin ? [i.evidenceOrigin] : [])))].sort();

  return {
    ...(origins.length ? { evidenceOrigins: origins } : {}),
    releaseId: release.id,
    name: release.name,
    verdict,
    items,
    releaseFindings: relFindings,
    counts,
    score,
  };
}
