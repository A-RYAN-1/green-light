// GL-4: the evidence source Forge uses. Jira REST for the release and its items, Teamwork Graph for
// pull requests, builds and deployments. Real data only: an item with nothing in the graph has no evidence.
import type { ReleasePolicy } from "../engine/index.js";
import type { JiraApi } from "./adapter.js";
import { DEFAULT_POLICY, JiraEvidenceSource } from "./jira-source.js";
import { TwgReader, type GraphApi } from "./twg-reader.js";

export interface TwgSourceOptions {
  policy?: ReleasePolicy;
  log?: (msg: string) => void;
}

export class TwgEvidenceSource extends JiraEvidenceSource {
  constructor(api: JiraApi, graph: GraphApi, siteUrl: string, cloudId: string, opts: TwgSourceOptions = {}) {
    super(api, siteUrl, new TwgReader(graph, cloudId, opts.log), opts.policy ?? DEFAULT_POLICY);
  }
}
