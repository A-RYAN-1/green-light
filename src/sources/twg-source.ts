// GL-4: the evidence source Forge uses. Jira REST for the release and its items, Teamwork Graph for
// pull requests, builds and deployments; when the graph cannot return an item (it lists artifacts
// but returns null for them, seen on real GitHub data 2026-11-19), the development panel answers
// reads Jira's Development summary instead. Real data only: an item neither reader can read is flagged, never treated as empty.
import type { ReleasePolicy } from "../engine/index.js";
import type { DevEvidence, DevEvidenceReader, IssueRef, JiraApi } from "./adapter.js";
import { DevSummaryReader } from "./dev-summary.js";
import { DEFAULT_POLICY, JiraEvidenceSource, type OriginTagged } from "./jira-source.js";
import { TwgReader, type GraphApi } from "./twg-reader.js";

export interface TwgSourceOptions {
  policy?: ReleasePolicy;
  log?: (msg: string) => void;
}

/** Graph first; on a graph failure, or when the fallback has newer builds or deployments, the fallback answers; when both fail the graph error is raised. */
export class GraphThenDevStatus implements DevEvidenceReader {
  readonly origin = "teamwork-graph" as const;

  constructor(
    private readonly graph: DevEvidenceReader,
    private readonly fallback: DevEvidenceReader,
    private readonly log: (msg: string) => void = () => {},
  ) {}

  async read(issue: IssueRef): Promise<OriginTagged> {
    let fromGraph: DevEvidence | null;
    try {
      fromGraph = await this.graph.read(issue);
    } catch (e) {
      this.log(`green-light: graph failed for ${issue.key}, reading the Development summary: ${e instanceof Error ? e.message : String(e)}`);
      try {
        return { ...(await this.fallback.read(issue) as DevEvidence), origin: this.fallback.origin };
      } catch (e2) {
        this.log(`green-light: Development summary failed for ${issue.key}: ${e2 instanceof Error ? e2.message : String(e2)}`);
        throw e;
      }
    }
    // The graph can lag Jira by days (2026-11-28: MOBL-64's failed build of 11-26 was still missing), so a newer summary wins.
    let summary: DevEvidence | null;
    try {
      summary = await this.fallback.read(issue);
    } catch {
      return { ...(fromGraph as DevEvidence), origin: this.graph.origin };
    }
    if (newest(summary) > newest(fromGraph)) {
      this.log(`green-light: graph is behind Jira for ${issue.key}, reading the Development summary`);
      return { ...(summary as DevEvidence), origin: this.fallback.origin };
    }
    return { ...(fromGraph as DevEvidence), origin: this.graph.origin };
  }
}

/** Newest build or deployment time, 0 when there is none. */
function newest(ev: DevEvidence | null): number {
  return Math.max(0, ...[...(ev?.builds ?? []), ...(ev?.deployments ?? [])].map((r) => Date.parse(r.updatedAt) || 0));
}

export class TwgEvidenceSource extends JiraEvidenceSource {
  constructor(api: JiraApi, graph: GraphApi, siteUrl: string, cloudId: string, opts: TwgSourceOptions = {}) {
    const twg = new TwgReader(graph, cloudId, opts.log);
    super(api, siteUrl, new GraphThenDevStatus(twg, new DevSummaryReader(api), opts.log), opts.policy ?? DEFAULT_POLICY);
  }
}
