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

/** Graph first; on a graph failure the fallback answers, and when it fails too the graph error is raised. */
export class GraphThenDevStatus implements DevEvidenceReader {
  readonly origin = "teamwork-graph" as const;

  constructor(
    private readonly graph: DevEvidenceReader,
    private readonly fallback: DevEvidenceReader,
    private readonly log: (msg: string) => void = () => {},
  ) {}

  async read(issue: IssueRef): Promise<OriginTagged> {
    try {
      return { ...(await this.graph.read(issue) as DevEvidence), origin: this.graph.origin };
    } catch (e) {
      this.log(`green-light: graph failed for ${issue.key}, reading the Development summary: ${e instanceof Error ? e.message : String(e)}`);
      try {
        return { ...(await this.fallback.read(issue) as DevEvidence), origin: this.fallback.origin };
      } catch (e2) {
        this.log(`green-light: Development summary failed for ${issue.key}: ${e2 instanceof Error ? e2.message : String(e2)}`);
        throw e;
      }
    }
  }
}

export class TwgEvidenceSource extends JiraEvidenceSource {
  constructor(api: JiraApi, graph: GraphApi, siteUrl: string, cloudId: string, opts: TwgSourceOptions = {}) {
    const twg = new TwgReader(graph, cloudId, opts.log);
    super(api, siteUrl, new GraphThenDevStatus(twg, new DevSummaryReader(api), opts.log), opts.policy ?? DEFAULT_POLICY);
  }
}
