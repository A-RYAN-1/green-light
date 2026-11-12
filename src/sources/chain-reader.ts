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
    }
    if (firstError !== undefined) throw firstError;
    return firstEmpty ?? null;
  }
}
