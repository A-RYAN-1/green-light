import { describe, expect, it } from "vitest";
import { evaluateRelease } from "../src/engine/index.js";
import {
  DEV_ARTIFACTS_OPERATION,
  GraphThenDevStatus,
  SourceError,
  TwgEvidenceSource,
  TwgReader,
  jiraIssueAri,
  mapTwgNodes,
  type DevEvidenceReader,
  type GraphApi,
  type IssueRef,
  type JiraApi,
  type TwgNode,
} from "../src/sources/index.js";

const SITE = "https://demo.atlassian.net";
const CLOUD = "18ce2576-47d1-478b-b8aa-1587b99d733b";
const ref = (key: string, labels: string[] = [], id = "1"): IssueRef => ({ id, key, url: `${SITE}/browse/${key}`, labels });

function graphOf(pages: Record<string, Array<{ nodes: TwgNode[]; next?: string }>>, calls: unknown[] = []): GraphApi {
  return {
    async query<T>(op: string, _q: string, vars: Record<string, unknown>) {
      calls.push({ op, ...vars });
      const list = pages[String(vars.id)] ?? [{ nodes: [] }];
      const idx = vars.after ? Number(String(vars.after).slice(1)) : 0;
      const page = list[idx]!;
      return {
        data: {
          jiraWorkItemDevelopmentArtifacts: {
            edges: page.nodes.map((node) => ({ node })),
            pageInfo: { hasNextPage: Boolean(page.next), endCursor: page.next ?? null },
          },
        } as T,
      };
    },
  };
}

describe("mapTwgNodes", () => {
  it("maps pull requests, builds and deployments and drops nodes without a URL", () => {
    const e = mapTwgNodes([
      { __typename: "ExternalPullRequest", id: "p", title: "Fix", url: "https://gh/p/1", status: "MERGED" },
      { __typename: "ExternalPullRequest", id: "p2", url: null, status: "OPEN" },
      { __typename: "ExternalBuild", id: "b", displayName: "ci #4", url: "https://ci/4", buildState: "FAILED", lastUpdatedAt: "2026-11-10T10:00:00Z" },
      { __typename: "ExternalDeployment", id: "d", url: "https://cd/1", deploymentState: "ROLLED_BACK", environment: { type: "STAGING", displayName: "eu" } },
      { __typename: "ExternalDeployment", id: "d2", url: "https://cd/2", deploymentState: "CANCELLED", environment: { type: "UNMAPPED", displayName: "prod-eu" } },
      { __typename: "ExternalCommit", id: "c", url: "https://gh/c/1" },
    ]);
    expect(e.pullRequests).toEqual([{ id: "p", title: "Fix", url: "https://gh/p/1", state: "merged" }]);
    expect(e.builds).toEqual([{ id: "b", name: "ci #4", url: "https://ci/4", state: "failed", updatedAt: "2026-11-10T10:00:00Z" }]);
    expect(e.deployments.map((d) => [d.environment, d.state])).toEqual([
      ["staging", "rolled_back"],
      ["production", "failed"],
    ]);
  });
});

describe("TwgReader", () => {
  it("asks for the issue ARI with a company-prefixed operation and follows pages", async () => {
    const calls: unknown[] = [];
    const ari = jiraIssueAri(CLOUD, "66401");
    const graph = graphOf(
      {
        [ari]: [
          { nodes: [{ __typename: "ExternalBuild", id: "b1", url: "https://ci/1", buildState: "SUCCESSFUL" }], next: "p1" },
          { nodes: [{ __typename: "ExternalPullRequest", id: "p1", url: "https://gh/1", status: "OPEN" }] },
        ],
      },
      calls,
    );
    const e = await new TwgReader(graph, CLOUD).read(ref("MOBL-59", [], "66401"));
    expect(ari).toBe(`ari:cloud:jira:${CLOUD}:issue/66401`);
    expect(calls).toEqual([
      { op: DEV_ARTIFACTS_OPERATION, id: ari, after: null },
      { op: DEV_ARTIFACTS_OPERATION, id: ari, after: "p1" },
    ]);
    expect(DEV_ARTIFACTS_OPERATION).toMatch(/^[a-z]{3,}_[A-Za-z]{4,}$/);
    expect(e.builds).toHaveLength(1);
    expect(e.pullRequests[0]?.state).toBe("open");
  });

  it("raises GraphQL errors instead of returning no evidence", async () => {
    const graph: GraphApi = { query: async () => ({ errors: [{ message: "scope missing" }] }) };
    await expect(new TwgReader(graph, CLOUD).read(ref("X-1"))).rejects.toThrow(/Teamwork Graph: scope missing/);
  });
});

describe("TwgReader retry", () => {
  it("retries a transient not-permitted error and then returns the evidence", async () => {
    let n = 0;
    const graph: GraphApi = {
      async query<T>() {
        n++;
        if (n < 3) return { errors: [{ message: "User is not permitted to query this organization" }] };
        return { data: { jiraWorkItemDevelopmentArtifacts: { edges: [], pageInfo: { hasNextPage: false } } } as T };
      },
    };
    const r = await new TwgReader(graph, CLOUD, undefined, async () => {}).read(ref("A-1"));
    expect(r).toEqual({ pullRequests: [], builds: [], deployments: [] });
    expect(n).toBe(3);
  });

  it("gives up after six not-permitted answers", async () => {
    const graph: GraphApi = { query: async () => ({ errors: [{ message: "User is not permitted to query this organization" }] }) };
    await expect(new TwgReader(graph, CLOUD, undefined, async () => {}).read(ref("A-1"))).rejects.toThrow(/not permitted/);
  });
});

describe("GraphThenDevStatus", () => {
  const reader = (origin: DevEvidenceReader["origin"], out: unknown): DevEvidenceReader => ({
    origin,
    read: async () => {
      if (out instanceof Error) throw out;
      return out as never;
    },
  });
  const some = { pullRequests: [{ id: "p", title: "t", url: "u", state: "merged" as const }], builds: [], deployments: [] };

  it("uses the graph when it answers", async () => {
    const r = await new GraphThenDevStatus(reader("teamwork-graph", some), reader("dev-status", new Error("not called"))).read(ref("A-1"));
    expect(r.origin).toBe("teamwork-graph");
  });

  it("falls back to the development panel when the graph fails, and logs it", async () => {
    const logs: string[] = [];
    const r = await new GraphThenDevStatus(reader("teamwork-graph", new Error("null nodes")), reader("dev-status", some), (m) => logs.push(m)).read(ref("A-1"));
    expect(r.origin).toBe("dev-status");
    expect(logs[0]).toMatch(/graph failed for A-1, reading the Development summary: null nodes/);
  });

  it("uses the Development summary when it has a newer build than the graph", async () => {
    const logs: string[] = [];
    const build = (state: "successful" | "failed", updatedAt: string) => ({ id: state, name: "build", url: "u", state, updatedAt });
    const graph = { ...some, builds: [build("successful", "2026-11-19T13:00:00.000Z")] };
    const summary = { ...some, builds: [build("failed", "2026-11-26T09:37:36.000-0500")] };
    const r = await new GraphThenDevStatus(reader("teamwork-graph", graph), reader("dev-status", summary), (m) => logs.push(m)).read(ref("A-1"));
    expect(r.origin).toBe("dev-status");
    expect(r.builds[0]!.state).toBe("failed");
    expect(logs[0]).toMatch(/graph is behind Jira for A-1/);
    const same = await new GraphThenDevStatus(reader("teamwork-graph", summary), reader("dev-status", summary)).read(ref("A-1"));
    expect(same.origin).toBe("teamwork-graph");
  });

  it("raises the graph error when both fail", async () => {
    await expect(new GraphThenDevStatus(reader("teamwork-graph", new Error("null nodes")), reader("dev-status", new Error("403"))).read(ref("A-1"))).rejects.toThrow("null nodes");
  });
});

describe("TwgEvidenceSource", () => {
  const api: JiraApi = {
    async getJson<T>(path: string): Promise<T> {
      if (path === "/rest/api/3/version/10100") return { id: "10100", name: "Mobile 2.4.0", projectId: 10, releaseDate: "2026-12-04" } as T;
      if (path === "/rest/api/3/search/jql")
        return { issues: [{ id: "1", key: "MOBL-58", fields: { summary: "Offline cart sync", labels: [], status: { statusCategory: { key: "done" } }, assignee: null } }] } as T;
      if (path.endsWith("/remotelink")) return [] as T;
      throw new Error(`unexpected ${path}`);
    },
  };
  const load = (graph: GraphApi) => new TwgEvidenceSource(api, graph, SITE, CLOUD).loadRelease({ versionId: "10100", projectKey: "MOBL", projectId: "10" });

  it("reads evidence from the graph only: an empty graph gives an item with no pull request", async () => {
    const result = evaluateRelease(await load(graphOf({})));
    expect(result.evidenceOrigins).toEqual(["teamwork-graph"]);
    expect(result.verdict).toBe("red");
  });

  it("marks an item unreadable when the graph fails, never as having no evidence", async () => {
    const graph: GraphApi = { query: async () => ({ errors: [{ message: "scope missing" }] }) };
    const result = evaluateRelease(await load(graph));
    expect(result.evidenceOrigins).not.toContain("teamwork-graph");
    expect(result.verdict).not.toBe("green");
  });

  it("refuses a non-numeric version id", async () => {
    const source = new TwgEvidenceSource(api, graphOf({}), SITE, CLOUD);
    await expect(source.loadRelease({ versionId: "1 OR 1=1", projectKey: "MOBL" })).rejects.toBeInstanceOf(SourceError);
  });
});

describe("describeErrors", () => {
  it("collapses null-node errors into one line with the artifact count", async () => {
    const one = (i: number) => ({
      message: `The field at path '/jiraWorkItemDevelopmentArtifacts/edges[${i}]/node' was declared as a non null type, but the code involved in retrieving data has wrongly returned a null value.`,
    });
    const graph: GraphApi = { query: async () => ({ errors: [one(0), one(1), one(1), one(4)] }) };
    await expect(new TwgReader(graph, CLOUD).read(ref("MOBL-58"))).rejects.toThrow(
      "Teamwork Graph lists 3 development artifacts on MOBL-58 but could not return them",
    );
  });
});
