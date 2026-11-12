// GL-4: the evidence source Forge uses. Jira REST for the release and its items, Teamwork Graph for
// pull requests, builds and deployments, and the synthetic demo only for seeded demo items that the
// graph has nothing for.
import type { ReleasePolicy } from "../engine/index.js";
import type { JiraApi } from "./adapter.js";
import { ChainReader } from "./chain-reader.js";
import { DemoEvidenceReader } from "./demo-reader.js";
import { DEFAULT_POLICY, JiraEvidenceSource } from "./jira-source.js";
import { TwgReader, type GraphApi } from "./twg-reader.js";

export interface TwgSourceOptions {
  policy?: ReleasePolicy;
  /** Serve synthetic evidence for seeded demo items (default true). */
  demoFallback?: boolean;
  log?: (msg: string) => void;
}

export class TwgEvidenceSource extends JiraEvidenceSource {
  constructor(api: JiraApi, graph: GraphApi, siteUrl: string, cloudId: string, opts: TwgSourceOptions = {}) {
    const readers = [new TwgReader(graph, cloudId, opts.log), ...(opts.demoFallback === false ? [] : [new DemoEvidenceReader()])];
    super(api, siteUrl, new ChainReader(readers, opts.log), opts.policy ?? DEFAULT_POLICY);
  }
}
