// The seam between where evidence comes from and the engine. Work items, statuses and linked
// pages always come from Jira REST; pull requests, builds and deployments come from a
// DevEvidenceReader: Jira's development panel (dev-status), its Development summary field, or Teamwork Graph.
import type { Build, Deployment, PullRequest, Release } from "../engine/index.js";

/** Where an item's pull requests, builds and deployments came from. */
export type EvidenceOrigin = "dev-status" | "dev-summary" | "teamwork-graph";

export interface IssueRef {
  id: string;
  key: string;
  url: string;
  labels: string[];
}

export interface DevEvidence {
  pullRequests: PullRequest[];
  builds: Build[];
  deployments: Deployment[];
}

export interface DevEvidenceReader {
  readonly origin: EvidenceOrigin;
  /** Evidence for one item; null when this reader has nothing to say about the item. */
  read(issue: IssueRef): Promise<DevEvidence | null>;
}

export function isEmptyEvidence(e: DevEvidence): boolean {
  return e.pullRequests.length === 0 && e.builds.length === 0 && e.deployments.length === 0;
}

export interface ReleaseRef {
  /** Jira project version id. */
  versionId: string;
  projectKey: string;
  /** When set, the version must belong to this project id, or the load fails. */
  projectId?: string;
}

export interface EvidenceSource {
  loadRelease(ref: ReleaseRef): Promise<Release>;
}

/** Minimal read-only HTTP surface over Jira REST; the Forge wrapper (as the user) implements it. */
export interface JiraApi {
  getJson<T>(path: string, query?: Record<string, string>): Promise<T>;
}

/** Raised when a source cannot give trustworthy evidence. Never swallowed into "no evidence". */
export class SourceError extends Error {
  constructor(
    message: string,
    readonly itemKey?: string,
  ) {
    super(message);
    this.name = "SourceError";
  }
}
