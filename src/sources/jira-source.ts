import type { Release, ReleasePolicy, WorkItem } from "../engine/index.js";
import { SourceError, type EvidenceSource, type JiraApi, type ReleaseRef } from "./adapter.js";
import {
  mapBuild,
  mapDeployment,
  mapPullRequest,
  mapRemoteLink,
  mapStatusCategory,
  type DevBuild,
  type DevDeployment,
  type DevPullRequest,
  type RemoteLink,
} from "./map.js";

interface JiraVersion {
  id: string;
  name: string;
  releaseDate?: string;
}

interface JiraIssue {
  id: string;
  key: string;
  fields: {
    summary?: string;
    status?: { statusCategory?: { key?: string } };
    assignee?: { accountId?: string; displayName?: string } | null;
  };
}

interface SearchPage {
  issues: JiraIssue[];
  nextPageToken?: string;
}

// Shape assumed from the Jira development panel; checked against the demo site before GL-3 relies on it.
interface DevDetail {
  detail?: Array<{ pullRequests?: unknown[]; builds?: unknown[]; deployments?: unknown[] }>;
}

export const DEFAULT_POLICY: ReleasePolicy = { preReleaseEnvironment: "staging", requireRunbook: true };

const MAX_ISSUES = 500;
const CONCURRENCY = 5;

export class RestEvidenceSource implements EvidenceSource {
  constructor(
    private readonly api: JiraApi,
    private readonly siteUrl: string,
    private readonly policy: ReleasePolicy = DEFAULT_POLICY,
  ) {}

  async loadRelease(ref: ReleaseRef): Promise<Release> {
    const version = await this.api.getJson<JiraVersion>(`/rest/api/3/version/${ref.versionId}`);
    const issues = await this.searchIssues(ref.versionId);
    const items = await mapPool(issues, CONCURRENCY, (issue) => this.loadItem(issue));
    return {
      id: version.id,
      name: version.name,
      url: `${this.siteUrl}/projects/${ref.projectKey}/versions/${version.id}`,
      ...(version.releaseDate ? { releaseDate: version.releaseDate } : {}),
      items,
      documents: [],
      policy: this.policy,
    };
  }

  private async searchIssues(versionId: string): Promise<JiraIssue[]> {
    const out: JiraIssue[] = [];
    let token: string | undefined;
    do {
      const query: Record<string, string> = {
        jql: `fixVersion = ${versionId} ORDER BY key ASC`,
        fields: "summary,status,assignee",
        maxResults: "100",
      };
      if (token) query.nextPageToken = token;
      const page = await this.api.getJson<SearchPage>("/rest/api/3/search/jql", query);
      out.push(...page.issues);
      token = page.nextPageToken;
      if (out.length > MAX_ISSUES) {
        throw new SourceError(`Release has more than ${MAX_ISSUES} work items; refusing to give a partial verdict`);
      }
    } while (token);
    return out;
  }

  private async loadItem(issue: JiraIssue): Promise<WorkItem> {
    try {
      const [prs, builds, deployments, links] = await Promise.all([
        this.dev(issue.id, "pullrequest", "pullRequests"),
        this.dev(issue.id, "build", "builds"),
        this.dev(issue.id, "deployment-environment", "deployments"),
        this.api.getJson<RemoteLink[]>(`/rest/api/3/issue/${issue.key}/remotelink`),
      ]);
      const assignee = issue.fields.assignee;
      return {
        key: issue.key,
        summary: issue.fields.summary ?? issue.key,
        url: `${this.siteUrl}/browse/${issue.key}`,
        status: mapStatusCategory(issue.fields.status?.statusCategory?.key),
        ...(assignee?.accountId
          ? { owner: { id: assignee.accountId, displayName: assignee.displayName ?? assignee.accountId, awayDays: [] } }
          : {}),
        pullRequests: (prs as DevPullRequest[]).flatMap((p, i) => mapPullRequest(p, `${issue.key}-pr-${i}`) ?? []),
        builds: (builds as DevBuild[]).flatMap((b, i) => mapBuild(b, `${issue.key}-build-${i}`) ?? []),
        deployments: (deployments as DevDeployment[]).flatMap((d, i) => mapDeployment(d, `${issue.key}-dep-${i}`) ?? []),
        documents: links.flatMap((l, i) => mapRemoteLink(l, `${issue.key}-doc-${i}`) ?? []),
      };
    } catch (e) {
      if (e instanceof SourceError) throw e;
      throw new SourceError(`Could not read evidence for ${issue.key}: ${e instanceof Error ? e.message : String(e)}`, issue.key);
    }
  }

  private async dev(issueId: string, dataType: string, field: "pullRequests" | "builds" | "deployments"): Promise<unknown[]> {
    const res = await this.api.getJson<DevDetail>("/rest/dev-status/latest/issue/detail", {
      issueId,
      applicationType: "bitbucket",
      dataType,
    });
    return (res.detail ?? []).flatMap((d) => d[field] ?? []);
  }
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i] as T);
    }
  });
  await Promise.all(workers);
  return results;
}
