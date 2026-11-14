// Teamwork Graph reader (GL-4). Uses the curated query jiraWorkItemDevelopmentArtifacts, which
// needs no Query Builder registration (schema read on the demo site 2026-11-12). Runs as the user
// only: Forge cannot call Teamwork Graph as the app. A scope the admin did not grant gives empty
// results, not an error, so the manifest lists every read:graph scope the query touches.
import type { Build, Deployment, PullRequest } from "../engine/index.js";
import { SourceError, type DevEvidence, type DevEvidenceReader, type IssueRef } from "./adapter.js";
import { mapBuildState, mapEnvironment, mapPullRequestState } from "./map.js";

/** One GraphQL call against Teamwork Graph; the Forge wrapper (asUser) implements it. */
export interface GraphApi {
  query<T>(operationName: string, query: string, variables: Record<string, unknown>): Promise<{ data?: T; errors?: Array<{ message?: string }> }>;
}

// The gateway rejects operations whose name is not <company>_<operation>.
export const DEV_ARTIFACTS_OPERATION = "greenlight_devArtifacts";

// Build and deployment both have a `state` field of different types, so they are aliased.
export const DEV_ARTIFACTS_QUERY = `query ${DEV_ARTIFACTS_OPERATION}($id: ID!, $after: String) {
  jiraWorkItemDevelopmentArtifacts(id: $id, first: 25, after: $after) {
    edges {
      node {
        __typename
        ... on ExternalPullRequest { id displayName title url status lastUpdatedAt }
        ... on ExternalBuild { id displayName url buildState: state lastUpdatedAt }
        ... on ExternalDeployment { id displayName url deploymentState: state lastUpdatedAt environment { displayName type } }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

export interface TwgNode {
  __typename?: string;
  id?: string;
  displayName?: string | null;
  title?: string | null;
  url?: string | null;
  status?: string | null;
  buildState?: string | null;
  deploymentState?: string | null;
  lastUpdatedAt?: string | null;
  environment?: { displayName?: string | null; type?: string | null } | null;
}

interface DevArtifactsData {
  jiraWorkItemDevelopmentArtifacts?: {
    edges?: Array<{ node?: TwgNode | null } | null> | null;
    pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
  } | null;
}

const MAX_PAGES = 8;
const RETRIES = 6;
const BACKOFF_MS = 300;
const EPOCH = new Date(0).toISOString();

export function jiraIssueAri(cloudId: string, issueId: string): string {
  return `ari:cloud:jira:${cloudId}:issue/${issueId}`;
}

export function mapTwgDeploymentState(state: string | null | undefined): Deployment["state"] {
  switch ((state ?? "").toUpperCase()) {
    case "SUCCESSFUL":
      return "successful";
    case "FAILED":
    case "CANCELLED":
      return "failed";
    case "ROLLED_BACK":
      return "rolled_back";
    default:
      return "in_progress";
  }
}

/** Pure: graph nodes to engine evidence. Nodes without a URL are dropped (every reason must link). */
export function mapTwgNodes(nodes: TwgNode[]): DevEvidence {
  const pullRequests: PullRequest[] = [];
  const builds: Build[] = [];
  const deployments: Deployment[] = [];
  nodes.forEach((n, i) => {
    if (!n.url) return;
    const id = n.id ?? `twg-${i}`;
    switch (n.__typename) {
      case "ExternalPullRequest":
        pullRequests.push({ id, title: n.title ?? n.displayName ?? n.url, url: n.url, state: mapPullRequestState(n.status ?? undefined) });
        break;
      case "ExternalBuild":
        builds.push({ id, name: n.displayName ?? "build", url: n.url, state: mapBuildState(n.buildState ?? undefined), updatedAt: n.lastUpdatedAt ?? EPOCH });
        break;
      case "ExternalDeployment": {
        const type = n.environment?.type;
        const envName = type && type !== "UNMAPPED" ? type : (n.environment?.displayName ?? undefined);
        deployments.push({
          id,
          url: n.url,
          environment: mapEnvironment(envName),
          state: mapTwgDeploymentState(n.deploymentState),
          updatedAt: n.lastUpdatedAt ?? EPOCH,
        });
        break;
      }
      default:
        break;
    }
  });
  return { pullRequests: dropSeededTwins(pullRequests), builds, deployments };
}

const DEMO_SUFFIX = " (synthetic demo)";

/**
 * The seeded demo pull request reaches the graph through Jira's dev data and the connector writes the
 * same pull request labelled "(synthetic demo)". Keep the labelled one so a demo item never lists the
 * same pull request twice, one of them unlabelled.
 */
function dropSeededTwins(prs: PullRequest[]): PullRequest[] {
  const labelled = new Set(prs.filter((p) => p.title.endsWith(DEMO_SUFFIX)).map((p) => p.title.slice(0, -DEMO_SUFFIX.length)));
  return prs.filter((p) => p.title.endsWith(DEMO_SUFFIX) || !labelled.has(p.title));
}

const NULL_NODE = /path '\/jiraWorkItemDevelopmentArtifacts\/edges\[(\d+)\]\/node' was declared as a non null type/g;

/**
 * One short line for GraphQL errors. The graph can list artifacts on an item yet fail to return
 * them (every node null, seen 2026-11-12 for data sent through Jira's DevInfo, Builds and
 * Deployments APIs); that is unreadable evidence, not "no evidence".
 */
export function describeErrors(errors: Array<{ message?: string }>, key: string): string {
  const text = errors.map((e) => e.message ?? "error").join("; ");
  const edges = new Set([...text.matchAll(NULL_NODE)].map((m) => m[1]));
  if (edges.size > 0) {
    return `Teamwork Graph lists ${edges.size} development artifact${edges.size === 1 ? "" : "s"} on ${key} but could not return ${edges.size === 1 ? "it" : "them"}`;
  }
  return `Teamwork Graph: ${text.slice(0, 300)}`;
}

export class TwgReader implements DevEvidenceReader {
  readonly origin = "teamwork-graph" as const;

  private diagnosed = false;

  constructor(
    private readonly graph: GraphApi,
    private readonly cloudId: string,
    private readonly log: (msg: string) => void = () => {},
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  /** Once per load: when nodes come back null, log the edge cursors to see what the graph links. */
  private async diagnose(issue: IssueRef, errors: Array<{ message?: string }>): Promise<void> {
    if (this.diagnosed || !errors.some((e) => /edges\[\d+\]\/node/.test(e.message ?? ""))) return;
    this.diagnosed = true;
    try {
      const res = await this.graph.query<{ jiraWorkItemDevelopmentArtifacts?: { edges?: Array<{ cursor?: string } | null> } }>(
        "greenlight_devArtifactCursors",
        "query greenlight_devArtifactCursors($id: ID!) { jiraWorkItemDevelopmentArtifacts(id: $id, first: 25) { edges { cursor } } }",
        { id: jiraIssueAri(this.cloudId, issue.id) },
      );
      const cursors = (res.data?.jiraWorkItemDevelopmentArtifacts?.edges ?? []).map((e) => e?.cursor ?? "null");
      this.log(`green-light: graph edge cursors for ${issue.key}: ${cursors.join(" | ").slice(0, 1500)}${res.errors?.length ? ` errors: ${String(res.errors[0]?.message).slice(0, 200)}` : ""}`);
    } catch (e) {
      this.log(`green-light: cursor diagnostic failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /**
   * "User is not permitted to query this organization" comes and goes for the same user within
   * minutes (seen 2026-11-13 on Version 1.0), so it is retried before it is reported. Null-node
   * errors are stable and are not retried.
   */
  private async queryWithRetry(issue: IssueRef, after: string | null): Promise<{ data?: DevArtifactsData; errors?: Array<{ message?: string }> }> {
    let res: { data?: DevArtifactsData; errors?: Array<{ message?: string }> } = {};
    for (let attempt = 0; attempt < RETRIES; attempt++) {
      res = await this.graph.query<DevArtifactsData>(DEV_ARTIFACTS_OPERATION, DEV_ARTIFACTS_QUERY, {
        id: jiraIssueAri(this.cloudId, issue.id),
        after,
      });
      if (!res.errors?.some((e) => /not permitted/i.test(e.message ?? "")) || res.errors.some((e) => /edges\[\d+\]\/node/.test(e.message ?? ""))) break;
      this.log(`green-light: graph said not permitted for ${issue.key}, attempt ${attempt + 1} of ${RETRIES}`);
      if (attempt < RETRIES - 1) await this.sleep(BACKOFF_MS * (attempt + 1));
    }
    return res;
  }

  async read(issue: IssueRef): Promise<DevEvidence> {
    const nodes: TwgNode[] = [];
    let after: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await this.queryWithRetry(issue, after);
      if (res.errors?.length) {
        await this.diagnose(issue, res.errors);
        throw new SourceError(describeErrors(res.errors, issue.key), issue.key);
      }
      const conn = res.data?.jiraWorkItemDevelopmentArtifacts;
      for (const edge of conn?.edges ?? []) if (edge?.node) nodes.push(edge.node);
      if (!conn?.pageInfo?.hasNextPage || !conn.pageInfo.endCursor) return mapTwgNodes(nodes);
      after = conn.pageInfo.endCursor;
    }
    throw new SourceError(`Teamwork Graph: more than ${MAX_PAGES * 25} development artifacts on ${issue.key}`, issue.key);
  }
}
