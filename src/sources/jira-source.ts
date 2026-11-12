import type { Release, ReleasePolicy, WorkItem } from "../engine/index.js";
import { SourceError, type EvidenceSource, type JiraApi, type ReleaseRef } from "./adapter.js";
import {
  mapBuild,
  mapPullRequest,
  mapRemoteLink,
  mapStatusCategory,
  mapTopEnvironment,
  type DevBuild,
  type DevPullRequest,
  type RemoteLink,
  type TopEnvironment,
} from "./map.js";

interface JiraVersion {
  id: string;
  name: string;
  projectId?: number;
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

// Jira development panel (dev-status), read on a real site 2026-11-12. Each provider is its own
// "instance type" (oAuth-<client id> for a dev-info app, cloud-providers for Builds and Deployments
// API apps, bitbucket, GitHub), so the summary is read first and detail is asked per listed type.
type DevDataType = "pullrequest" | "build" | "deployment-environment";

interface DevSummary {
  summary?: Partial<
    Record<DevDataType, { overall?: { count?: number; topEnvironments?: TopEnvironment[] }; byInstanceType?: Record<string, unknown> }>
  >;
}

interface DevDetail {
  detail?: Array<{
    pullRequests?: DevPullRequest[];
    builds?: DevBuild[];
    jswddBuildsData?: Array<{ builds?: DevBuild[] }>;
  }>;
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
    // The id goes into a path and a JQL string, so only a numeric Jira id is accepted.
    if (!/^\d+$/.test(ref.versionId)) throw new SourceError(`Not a Jira version id: ${ref.versionId}`);
    const version = await this.api.getJson<JiraVersion>(`/rest/api/3/version/${ref.versionId}`);
    if (ref.projectId !== undefined && String(version.projectId) !== ref.projectId) {
      throw new SourceError(`Version ${ref.versionId} is not in project ${ref.projectKey}`);
    }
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
      const [summary, links] = await Promise.all([
        this.api.getJson<DevSummary>("/rest/dev-status/latest/issue/summary", { issueId: issue.id }),
        this.api.getJson<RemoteLink[]>(`/rest/api/3/issue/${issue.key}/remotelink`),
      ]);
      const [prDetail, buildDetail] = await Promise.all([
        this.detail(issue.id, "pullrequest", summary),
        this.detail(issue.id, "build", summary),
      ]);
      const prs = prDetail.flatMap((d) => d.pullRequests ?? []);
      const builds = buildDetail.flatMap((d) => [...(d.builds ?? []), ...(d.jswddBuildsData ?? []).flatMap((j) => j.builds ?? [])]);
      const envs = summary.summary?.["deployment-environment"]?.overall?.topEnvironments ?? [];
      const url = `${this.siteUrl}/browse/${issue.key}`;
      const assignee = issue.fields.assignee;
      return {
        key: issue.key,
        summary: issue.fields.summary ?? issue.key,
        url,
        status: mapStatusCategory(issue.fields.status?.statusCategory?.key),
        ...(assignee?.accountId
          ? { owner: { id: assignee.accountId, displayName: assignee.displayName ?? assignee.accountId, awayDays: [] } }
          : {}),
        pullRequests: prs.flatMap((p, i) => mapPullRequest(p, `${issue.key}-pr-${i}`) ?? []),
        builds: builds.flatMap((b, i) => mapBuild(b, `${issue.key}-build-${i}`) ?? []),
        deployments: envs.flatMap((e, i) => mapTopEnvironment(e, `${issue.key}-env-${i}`, url) ?? []),
        documents: links.flatMap((l, i) => mapRemoteLink(l, `${issue.key}-doc-${i}`) ?? []),
      };
    } catch (e) {
      if (e instanceof SourceError) throw e;
      throw new SourceError(`Could not read evidence for ${issue.key}: ${e instanceof Error ? e.message : String(e)}`, issue.key);
    }
  }

  /** Detail for one data type, asked once per provider the summary lists; nothing listed means no request. */
  private async detail(issueId: string, dataType: DevDataType, summary: DevSummary): Promise<NonNullable<DevDetail["detail"]>> {
    const types = Object.keys(summary.summary?.[dataType]?.byInstanceType ?? {});
    const pages = await Promise.all(
      types.map((applicationType) =>
        this.api.getJson<DevDetail>("/rest/dev-status/latest/issue/detail", { issueId, applicationType, dataType }),
      ),
    );
    return pages.flatMap((p) => p.detail ?? []);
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
