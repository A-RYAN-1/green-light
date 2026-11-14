import type { Release, ReleasePolicy, WorkItem } from "../engine/index.js";
import {
  SourceError,
  type DevEvidence,
  type DevEvidenceReader,
  type EvidenceOrigin,
  type EvidenceSource,
  type IssueRef,
  type JiraApi,
  type ReleaseRef,
} from "./adapter.js";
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
    labels?: string[];
    status?: { name?: string; statusCategory?: { key?: string } };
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

/**
 * Loads a release from Jira REST (version, work items, statuses, assignees, Confluence links) and
 * asks the reader for each item's pull requests, builds and deployments.
 */
export class JiraEvidenceSource implements EvidenceSource {
  constructor(
    protected readonly api: JiraApi,
    protected readonly siteUrl: string,
    private readonly reader: DevEvidenceReader,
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
        fields: "summary,status,assignee,labels",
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
    const url = `${this.siteUrl}/browse/${issue.key}`;
    const ref: IssueRef = { id: issue.id, key: issue.key, url, labels: issue.fields.labels ?? [] };
    try {
      const [read, links] = await Promise.all([
        // One unreadable item must not hide the verdict on the other items; it becomes an amber finding.
        this.reader.read(ref).then(
          (d) => ({ dev: d, error: undefined as string | undefined }),
          (e: unknown) => ({ dev: null, error: (e instanceof Error ? e.message : String(e)).slice(0, 200) }),
        ),
        this.api.getJson<RemoteLink[]>(`/rest/api/3/issue/${issue.key}/remotelink`),
      ]);
      const dev: DevEvidence | null = read.dev;
      const evidenceError = read.error;
      const assignee = issue.fields.assignee;
      return {
        key: issue.key,
        summary: issue.fields.summary ?? issue.key,
        url,
        status: mapStatusCategory(issue.fields.status?.statusCategory?.key),
        ...(issue.fields.status?.name ? { statusName: issue.fields.status.name } : {}),
        ...(assignee?.accountId
          ? { owner: { id: assignee.accountId, displayName: assignee.displayName ?? assignee.accountId, awayDays: [] } }
          : {}),
        pullRequests: dev?.pullRequests ?? [],
        builds: dev?.builds ?? [],
        deployments: dev?.deployments ?? [],
        ...(evidenceError !== undefined ? { evidenceError } : {}),
        documents: links.flatMap((l, i) => mapRemoteLink(l, `${issue.key}-doc-${i}`) ?? []),
        evidenceOrigin: evidenceError !== undefined ? "unreadable" : ((dev as OriginTagged | null)?.origin ?? this.reader.origin),
      };
    } catch (e) {
      if (e instanceof SourceError) throw e;
      throw new SourceError(`Could not read evidence for ${issue.key}: ${e instanceof Error ? e.message : String(e)}`, issue.key);
    }
  }
}

/** A reader that combines others can say which one answered. */
export type OriginTagged = DevEvidence & { origin?: EvidenceOrigin };

/** Jira's development panel. Works with an API token; Forge's asUser cannot read it (checked 2026-11-12). */
export class DevStatusReader implements DevEvidenceReader {
  readonly origin = "dev-status" as const;

  constructor(private readonly api: JiraApi) {}

  async read(issue: IssueRef): Promise<DevEvidence> {
    const summary = await this.api.getJson<DevSummary>("/rest/dev-status/latest/issue/summary", { issueId: issue.id });
    const [prDetail, buildDetail] = await Promise.all([
      this.detail(issue.id, "pullrequest", summary),
      this.detail(issue.id, "build", summary),
    ]);
    const prs = prDetail.flatMap((d) => d.pullRequests ?? []);
    const builds = buildDetail.flatMap((d) => [...(d.builds ?? []), ...(d.jswddBuildsData ?? []).flatMap((j) => j.builds ?? [])]);
    const envs = summary.summary?.["deployment-environment"]?.overall?.topEnvironments ?? [];
    return {
      pullRequests: prs.flatMap((p, i) => mapPullRequest(p, `${issue.key}-pr-${i}`) ?? []),
      builds: builds.flatMap((b, i) => mapBuild(b, `${issue.key}-build-${i}`) ?? []),
      deployments: envs.flatMap((e, i) => mapTopEnvironment(e, `${issue.key}-env-${i}`, issue.url) ?? []),
    };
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

/** The GL-2 source: Jira REST plus the development panel. Used outside Forge (scripts/check-live.mjs). */
export class RestEvidenceSource extends JiraEvidenceSource {
  constructor(api: JiraApi, siteUrl: string, policy: ReleasePolicy = DEFAULT_POLICY) {
    super(api, siteUrl, new DevStatusReader(api), policy);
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
