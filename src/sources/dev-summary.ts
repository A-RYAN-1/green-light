// Reads Jira's own Development summary (the "Development" custom field) as the viewing user. Forge can
// read an issue field where it cannot read the development panel or, on this site, the graph's nodes.
// It carries states and counts but no per-item links, so every piece of evidence links to the work item,
// whose Development panel lists the real pull requests, builds and deployments.
import type { Build, Deployment, PullRequest } from "../engine/index.js";
import type { DevEvidence, DevEvidenceReader, IssueRef, JiraApi } from "./adapter.js";
import { mapPullRequestState, mapTopEnvironment, type TopEnvironment } from "./map.js";

interface Summary {
  pullrequest?: { overall?: { count?: number; state?: string; lastUpdated?: string } };
  build?: { overall?: { count?: number; failedBuildCount?: number; successfulBuildCount?: number; lastUpdated?: string } };
  "deployment-environment"?: { overall?: { topEnvironments?: TopEnvironment[] } };
}

const EPOCH = new Date(0).toISOString();

/** The field's value is a Jira map printed as text with the summary JSON in `json=`. */
export function parseDevSummary(value: unknown): Summary {
  if (value === null || value === undefined || value === "{}") return {};
  const i = typeof value === "string" ? value.indexOf("json=") : -1;
  if (typeof value !== "string" || i < 0 || !value.endsWith("}")) throw new Error("Development field has an unexpected shape");
  const json = value.slice(i + 5, -1);
  return (JSON.parse(json) as { cachedValue?: { summary?: Summary } }).cachedValue?.summary ?? {};
}

export function mapDevSummary(summary: Summary, issue: IssueRef): DevEvidence {
  const pr = summary.pullrequest?.overall;
  const b = summary.build?.overall;
  const pullRequests: PullRequest[] = pr?.count
    ? [{ id: `${issue.key}-prs`, title: `${pr.count} pull request${pr.count === 1 ? "" : "s"} (${(pr.state ?? "unknown").toLowerCase()})`, url: issue.url, state: mapPullRequestState(pr.state) }]
    : [];
  // shortcut: the summary does not say which build ran last, so failed builds are placed last (never guess green); upgrade when the graph returns nodes.
  // Both share one timestamp, so the engine breaks the tie by id: the ids sort the failed build last (2026-11-24: "-ok-" sorted after "-fail-" and hid a failed build).
  const at = b?.lastUpdated ?? EPOCH;
  const builds: Build[] = [
    ...Array.from({ length: b?.successfulBuildCount ?? 0 }, (_, i): Build => ({ id: `${issue.key}-build-1-ok-${i}`, name: "build", url: issue.url, state: "successful", updatedAt: at })),
    ...Array.from({ length: b?.failedBuildCount ?? 0 }, (_, i): Build => ({ id: `${issue.key}-build-2-fail-${i}`, name: "build", url: issue.url, state: "failed", updatedAt: at })),
  ];
  const deployments: Deployment[] = (summary["deployment-environment"]?.overall?.topEnvironments ?? []).flatMap(
    (e, i) => mapTopEnvironment(e, `${issue.key}-env-${i}`, issue.url) ?? [],
  );
  return { pullRequests, builds, deployments };
}

export class DevSummaryReader implements DevEvidenceReader {
  readonly origin = "dev-summary" as const;
  private fieldId?: Promise<string>;

  constructor(private readonly api: JiraApi) {}

  private field(): Promise<string> {
    this.fieldId ??= this.api
      .getJson<Array<{ id: string; schema?: { custom?: string } }>>("/rest/api/3/field")
      .then((fs) => {
        const f = fs.find((x) => x.schema?.custom?.endsWith(":devsummarycf"));
        if (!f) throw new Error("This site has no Development field");
        return f.id;
      });
    return this.fieldId;
  }

  async read(issue: IssueRef): Promise<DevEvidence> {
    const id = await this.field();
    const res = await this.api.getJson<{ fields?: Record<string, unknown> }>(`/rest/api/3/issue/${encodeURIComponent(issue.key)}`, { fields: id });
    return mapDevSummary(parseDevSummary(res.fields?.[id]), issue);
  }
}
