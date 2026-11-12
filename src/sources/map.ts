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

export function mapEnvironment(type: string | undefined): Environment {
  switch ((type ?? "").toLowerCase()) {
    case "production":
      return "production";
    case "staging":
      return "staging";
    case "testing":
      return "testing";
    default:
      return "development";
  }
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

export interface DevBuild {
  id?: string;
  name?: string;
  url?: string;
  state?: string;
  lastUpdated?: string;
}

export function mapBuild(b: DevBuild, fallbackId: string): Build | undefined {
  if (!b.url) return undefined;
  return {
    id: b.id ?? fallbackId,
    name: b.name ?? "build",
    url: b.url,
    state: mapBuildState(b.state),
    updatedAt: b.lastUpdated ?? new Date(0).toISOString(),
  };
}

export interface DevDeployment {
  id?: string;
  url?: string;
  state?: string;
  environment?: { type?: string };
  lastUpdated?: string;
}

export function mapDeployment(d: DevDeployment, fallbackId: string): Deployment | undefined {
  if (!d.url) return undefined;
  return {
    id: d.id ?? fallbackId,
    url: d.url,
    environment: mapEnvironment(d.environment?.type),
    state: mapDeploymentState(d.state),
    updatedAt: d.lastUpdated ?? new Date(0).toISOString(),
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
