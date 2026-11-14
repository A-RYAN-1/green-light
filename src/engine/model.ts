// Evidence model: what the sources (Teamwork Graph or REST) hand to the engine.
// Every field is plain data so the engine stays pure and testable.

export type StatusCategory = "todo" | "in_progress" | "done";

export type PullRequestState = "draft" | "open" | "merged" | "declined";

export type BuildState = "successful" | "failed" | "in_progress" | "unknown";

export type DeploymentState = "successful" | "failed" | "in_progress" | "rolled_back";

export type Environment = "development" | "testing" | "staging" | "production";

export type DocumentKind = "runbook" | "release_notes" | "design" | "other";

export interface PullRequest {
  id: string;
  title: string;
  url: string;
  state: PullRequestState;
}

export interface Build {
  id: string;
  name: string;
  url: string;
  state: BuildState;
  /** ISO 8601 time the build finished or last changed. */
  updatedAt: string;
}

export interface Deployment {
  id: string;
  url: string;
  environment: Environment;
  state: DeploymentState;
  /** ISO 8601 time of the deployment. */
  updatedAt: string;
}

export interface LinkedDocument {
  id: string;
  title: string;
  url: string;
  kind: DocumentKind;
}

export interface Person {
  id: string;
  displayName: string;
  /** Whole days (YYYY-MM-DD) the person is away, from calendar events. */
  awayDays: string[];
}

export interface WorkItem {
  key: string;
  summary: string;
  url: string;
  status: StatusCategory;
  /** Jira status name ("Testing"), shown in reasons. */
  statusName?: string;
  owner?: Person;
  pullRequests: PullRequest[];
  builds: Build[];
  deployments: Deployment[];
  documents: LinkedDocument[];
  /** Where the pull requests, builds and deployments came from (shown, never used by the rules). */
  evidenceOrigin?: string;
  /** Set when the evidence for this item could not be read; the rules then say so and nothing else about code. */
  evidenceError?: string;
}

export interface ReleasePolicy {
  /** Environment a merged change must reach before release (default staging). */
  preReleaseEnvironment: Environment;
  /** The release needs a linked rollback runbook. */
  requireRunbook: boolean;
}

export interface Release {
  id: string;
  name: string;
  url: string;
  /** YYYY-MM-DD, when set. */
  releaseDate?: string;
  items: WorkItem[];
  /** Documents linked to the release itself (release notes, runbook). */
  documents: LinkedDocument[];
  policy: ReleasePolicy;
}

export type Severity = "red" | "amber";

export type Verdict = "green" | "amber" | "red";

export type RuleId =
  | "done-pr-not-merged"
  | "done-no-code"
  | "merged-not-done"
  | "build-failed"
  | "build-running"
  | "not-deployed"
  | "deployment-failed"
  | "owner-away"
  | "no-runbook"
  | "evidence-unreadable"
  | "not-done"
  | "empty-release";

export interface Finding {
  rule: RuleId;
  severity: Severity;
  /** Work item key, or undefined for a finding about the release itself. */
  itemKey?: string;
  message: string;
  /** Link to the evidence (PR, build, deployment, release). */
  url: string;
}

export interface ItemResult {
  key: string;
  summary: string;
  url: string;
  verdict: Verdict;
  findings: Finding[];
  evidenceOrigin?: string;
}

export interface ReleaseResult {
  releaseId: string;
  name: string;
  verdict: Verdict;
  /** Items sorted red first, then amber, then green; key order inside a group. */
  items: ItemResult[];
  releaseFindings: Finding[];
  counts: Record<Verdict, number>;
  /** Distinct evidence origins of the items, when the source records them. */
  evidenceOrigins?: string[];
  /** Share of items that are green, 0 to 100, rounded down. Always shown next to the reasons. */
  score: number;
}
