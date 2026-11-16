import { describe, expect, it } from "vitest";
import { DEMO_ITEMS } from "../src/demo/fixture.js";
import { evaluateRelease } from "../src/engine/index.js";
import {
  ChainReader,
  DemoEvidenceReader,
  DEV_ARTIFACTS_OPERATION,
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

describe("DemoEvidenceReader", () => {
  const demo = new DemoEvidenceReader();

  it("answers only for items with the demo label and a known seed label", async () => {
    expect(await demo.read(ref("REAL-1"))).toBeNull();
    expect(await demo.read(ref("REAL-2", ["gl-seed-b"]))).toBeNull();
    expect(await demo.read(ref("MOBL-99", ["green-light-demo", "gl-seed-z"]))).toBeNull();
    const b = await demo.read(ref("MOBL-59", ["green-light-demo", "gl-seed-b"]));
    expect(b?.pullRequests).toEqual([
      { id: "pr-MOBL-59", title: "Use the new biometric prompt API", url: "https://green-light-evidence.vercel.app/#pr-mobl-59", state: "open" },
    ]);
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

describe("ChainReader", () => {
  const fixed = (origin: DevEvidenceReader["origin"], out: unknown): DevEvidenceReader => ({
    origin,
    read: async () => {
      if (out instanceof Error) throw out;
      return out as never;
    },
  });
  const some = { pullRequests: [{ id: "p", title: "t", url: "u", state: "merged" as const }], builds: [], deployments: [] };
  const none = { pullRequests: [], builds: [], deployments: [] };

  it("keeps the first reader with evidence and tags its origin", async () => {
    const r = await new ChainReader([fixed("teamwork-graph", none), fixed("synthetic-demo", some)]).read(ref("A-1"));
    expect(r?.origin).toBe("synthetic-demo");
  });

  it("prefers the graph when it has evidence", async () => {
    const r = await new ChainReader([fixed("teamwork-graph", some), fixed("synthetic-demo", some)]).read(ref("A-1"));
    expect(r?.origin).toBe("teamwork-graph");
  });

  it("returns empty evidence from the first reader when nobody has any", async () => {
    const r = await new ChainReader([fixed("teamwork-graph", none), fixed("synthetic-demo", null)]).read(ref("A-1"));
    expect(r).toEqual({ ...none, origin: "teamwork-graph" });
  });

  it("uses the demo reader's empty answer for a seeded item after a graph failure", async () => {
    const r = await new ChainReader([fixed("teamwork-graph", new Error("User is not permitted to query this organization")), fixed("synthetic-demo", none)]).read(ref("A-5"));
    expect(r).toEqual({ ...none, origin: "teamwork-graph" });
  });

  it("skips a failed reader only when a later one answers, and logs it", async () => {
    const logs: string[] = [];
    const ok = await new ChainReader([fixed("teamwork-graph", new Error("401")), fixed("synthetic-demo", some)], (m) => logs.push(m)).read(ref("A-1"));
    expect(ok?.origin).toBe("synthetic-demo");
    expect(logs[0]).toMatch(/teamwork-graph failed for A-1: 401/);
    await expect(new ChainReader([fixed("teamwork-graph", new Error("401")), fixed("synthetic-demo", null)]).read(ref("A-1"))).rejects.toThrow("401");
  });
});

describe("TwgEvidenceSource on the seeded demo release", () => {
  const keys = DEMO_ITEMS.map((_, i) => `MOBL-${58 + i}`);
  const status = (s: string) => (s === "Done" ? "done" : s === "In Progress" ? "indeterminate" : "new");
  const api: JiraApi = {
    async getJson<T>(path: string): Promise<T> {
      if (path === "/rest/api/3/version/10100") return { id: "10100", name: "Mobile 2.4.0", projectId: 10, releaseDate: "2026-12-04" } as T;
      if (path === "/rest/api/3/search/jql")
        return {
          issues: DEMO_ITEMS.map((it, i) => ({
            id: String(66400 + i),
            key: keys[i],
            fields: { summary: it.summary, labels: ["green-light-demo", `gl-seed-${it.id}`], status: { statusCategory: { key: status(it.status) } }, assignee: null },
          })),
        } as T;
      if (path === "/rest/api/3/issue/MOBL-58/remotelink") return [{ object: { url: `${SITE}/wiki/spaces/ITO/pages/1`, title: "Mobile 2.4.0 rollback runbook" } }] as T;
      if (path.endsWith("/remotelink")) return [] as T;
      throw new Error(`unexpected ${path}`);
    },
  };

  it("falls back to labelled synthetic evidence when the graph is empty, and gives the expected verdict", async () => {
    const source = new TwgEvidenceSource(api, graphOf({}), SITE, CLOUD);
    const release = await source.loadRelease({ versionId: "10100", projectKey: "MOBL", projectId: "10" });
    const result = evaluateRelease(release);
    expect(result.evidenceOrigins).toContain("synthetic-demo");
    expect(result.verdict).toBe("red");
    expect(result.score).toBe(28);
    expect(result.counts).toEqual({ red: 3, amber: 2, green: 2 });
  });

  it("never serves demo data when the fallback is off", async () => {
    const source = new TwgEvidenceSource(api, graphOf({}), SITE, CLOUD, { demoFallback: false });
    const result = evaluateRelease(await source.loadRelease({ versionId: "10100", projectKey: "MOBL", projectId: "10" }));
    expect(result.evidenceOrigins).toEqual(["teamwork-graph"]);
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

describe("mapTwgNodes seeded twin", () => {
  it("keeps only the labelled pull request when the same one is also listed unlabelled", () => {
    const pr = (id: string, title: string) => ({ __typename: "ExternalPullRequest", id, title, url: `https://x/${id}`, status: "OPEN" }) as never;
    const r = mapTwgNodes([pr("1", "Do it"), pr("2", "Do it (synthetic demo)"), pr("3", "Other")]);
    expect(r.pullRequests.map((p) => p.title)).toEqual(["Do it (synthetic demo)", "Other"]);
  });
});
