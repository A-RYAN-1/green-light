// Pure mappers from Jira REST shapes to the engine model. No I/O, so every branch is testable.
import type {
  Build,
  BuildState,
  Deployment,
  DeploymentState,
  DocumentKind,
  Environment,
  LinkedDocument,
  PullRequest,
  PullRequestState,
  StatusCategory,
} from "../engine/index.js";

export function mapStatusCategory(key: string | undefined): StatusCategory {
  if (key === "done") return "done";
  if (key === "indeterminate") return "in_progress";
  return "todo";
}

export function mapPullRequestState(status: string | undefined): PullRequestState {
  switch ((status ?? "").toUpperCase()) {
    case "MERGED":
      return "merged";
    case "DECLINED":
    case "SUPERSEDED":
      return "declined";
    case "DRAFT":
      return "draft";
    default:
      return "open";
  }
}

export function mapBuildState(state: string | undefined): BuildState {
  switch ((state ?? "").toLowerCase()) {
    case "successful":
    case "success":
      return "successful";
    case "failed":
    case "failure":
      return "failed";
    case "in_progress":
    case "inprogress":
    case "pending":
      return "in_progress";
    default:
      return "unknown";
  }
}

export function mapDeploymentState(state: string | undefined): DeploymentState {
  switch ((state ?? "").toLowerCase()) {
    case "successful":
    case "success":
      return "successful";
    case "failed":
    case "failure":
      return "failed";
    case "rolled_back":
    case "rolledback":
      return "rolled_back";
    default:
      return "in_progress";
  }
}

/** Maps an environment type or a display name ("Production", "prod-eu", "QA") to the engine's four tiers. */
export function mapEnvironment(name: string | undefined): Environment {
  const n = (name ?? "").toLowerCase();
  if (/stag|pre-?prod|\buat\b/.test(n)) return "staging";
  if (/\bprod/.test(n)) return "production";
  if (/test|\bqa\b/.test(n)) return "testing";
  return "development";
}

export function classifyDocument(title: string): DocumentKind {
  const t = title.toLowerCase();
  if (/(runbook|rollback|playbook)/.test(t)) return "runbook";
  if (/release\s*notes?|changelog/.test(t)) return "release_notes";
  if (/(design|rfc|architecture|adr)/.test(t)) return "design";
  return "other";
}

/** Jira development-panel pull request entry (dev-status detail, dataType=pullrequest). */
export interface DevPullRequest {
  id?: string;
  name?: string;
  url?: string;
  status?: string;
}

export function mapPullRequest(pr: DevPullRequest, fallbackId: string): PullRequest | undefined {
  if (!pr.url) return undefined;
  return {
    id: pr.id ?? fallbackId,
    title: pr.name ?? pr.url,
    url: pr.url,
    state: mapPullRequestState(pr.status),
  };
}

/**
 * Build entry from dev-status detail (dataType=build). Providers that use the Builds API land
 * under detail[].jswddBuildsData[].builds[] with displayName; checked on a real site 2026-11-12.
 */
export interface DevBuild {
  id?: string;
  displayName?: string;
  name?: string;
  url?: string;
  state?: string;
  lastUpdated?: string;
}

export function mapBuild(b: DevBuild, fallbackId: string): Build | undefined {
  if (!b.url) return undefined;
  return {
    id: b.id ?? fallbackId,
    name: b.displayName ?? b.name ?? "build",
    url: b.url,
    state: mapBuildState(b.state),
    updatedAt: b.lastUpdated ?? new Date(0).toISOString(),
  };
}

/**
 * Highest environment a work item reached, from the dev-status summary. Detail for Deployments API
 * providers comes back empty, so the summary is the only REST view: one environment, its latest
 * status, no deployment URL. Teamwork Graph (GL-4) gives every deployment.
 */
export interface TopEnvironment {
  title?: string;
  status?: string;
  lastUpdated?: string;
}

export function mapTopEnvironmentStatus(status: string | undefined): DeploymentState {
  switch ((status ?? "").toUpperCase()) {
    case "DEPLOYED":
      return "successful";
    case "ROLLED_BACK":
      return "rolled_back";
    case "NOT_DEPLOYED":
      return "failed";
    default:
      return "in_progress";
  }
}

export function mapTopEnvironment(env: TopEnvironment, fallbackId: string, itemUrl: string): Deployment | undefined {
  if (!env.title) return undefined;
  return {
    id: fallbackId,
    url: itemUrl,
    environment: mapEnvironment(env.title),
    state: mapTopEnvironmentStatus(env.status),
    updatedAt: env.lastUpdated ?? new Date(0).toISOString(),
  };
}

export interface RemoteLink {
  object?: { url?: string; title?: string };
}

/** Keep only Confluence page links; other remote links are not release evidence. */
export function mapRemoteLink(link: RemoteLink, fallbackId: string): LinkedDocument | undefined {
  const url = link.object?.url;
  if (!url || !/\/wiki\//.test(url)) return undefined;
  const title = link.object?.title ?? url;
  return { id: fallbackId, title, url, kind: classifyDocument(title) };
}
