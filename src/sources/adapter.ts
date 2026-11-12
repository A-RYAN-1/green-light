// The seam between where evidence comes from and the engine. REST implements it now;
// a Teamwork Graph source (GL-4) implements the same interface and replaces it.
import type { Release } from "../engine/index.js";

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
