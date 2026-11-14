// Tries readers in order and keeps the first that has evidence for the item. A reader that fails is
// skipped only when a later one answers; when none does, the first failure is raised, so a broken
// source never turns into "no evidence".
import { isEmptyEvidence, type DevEvidence, type DevEvidenceReader, type EvidenceOrigin, type IssueRef } from "./adapter.js";
import type { OriginTagged } from "./jira-source.js";

export class ChainReader implements DevEvidenceReader {
  readonly origin: EvidenceOrigin;

  constructor(
    private readonly readers: DevEvidenceReader[],
    private readonly log: (msg: string) => void = () => {},
  ) {
    if (readers.length === 0) throw new Error("ChainReader needs at least one reader");
    this.origin = readers[0]!.origin;
  }

  async read(issue: IssueRef): Promise<OriginTagged | null> {
    let firstError: unknown;
    let firstEmpty: OriginTagged | undefined;
    let demoEmpty: OriginTagged | undefined;
    for (const r of this.readers) {
      let got: DevEvidence | null;
      try {
        got = await r.read(issue);
      } catch (e) {
        this.log(`green-light: ${r.origin} failed for ${issue.key}: ${e instanceof Error ? e.message : String(e)}`);
        firstError ??= e;
        continue;
      }
      if (!got) continue;
      if (!isEmptyEvidence(got)) return { ...got, origin: r.origin };
      firstEmpty ??= { ...got, origin: r.origin };
      if (r.origin === "synthetic-demo") demoEmpty = { ...got, origin: r.origin };
    }
    // A seeded demo item with nothing attached is a real answer from the demo reader, so a graph
    // failure before it must not turn that into an error (the "No verdict" page error, 2026-11-12).
    // Empty evidence is not demo data, so it must not raise the "synthetic demo evidence" banner
    // (MOBL-63 has no pull request anywhere; the banner stayed after the connector synced, 2026-11-14).
    if (demoEmpty) return { ...demoEmpty, origin: this.origin };
    if (firstError !== undefined) throw firstError;
    return firstEmpty ?? null;
  }
}
