import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { evaluateRelease } from "../src/engine/index.js";
import {
  RestEvidenceSource,
  SourceError,
  classifyDocument,
  mapBuildState,
  mapDeploymentState,
  mapEnvironment,
  mapPullRequestState,
  mapRemoteLink,
  mapStatusCategory,
  mapTopEnvironment,
  type JiraApi,
} from "../src/sources/index.js";

const SITE = "https://example.atlassian.net";

function fakeApi(handlers: Record<string, (q?: Record<string, string>) => unknown>): JiraApi {
  return {
    async getJson<T>(path: string, query?: Record<string, string>): Promise<T> {
      const h = handlers[path];
      if (!h) throw new Error(`unexpected GET ${path}`);
      return h(query) as T;
    },
  };
}

let detailCalls: string[] = [];

function happyApi(): JiraApi {
  detailCalls = [];
  return fakeApi({
    "/rest/api/3/version/10001": () => ({ id: "10001", name: "2.4", releaseDate: "2026-12-01", projectId: 77 }),
    "/rest/api/3/search/jql": (q) =>
      q?.nextPageToken
        ? { issues: [{ id: "2", key: "GL-2", fields: { summary: "Second", status: { statusCategory: { key: "indeterminate" } }, assignee: null } }] }
        : {
            issues: [{ id: "1", key: "GL-1", fields: { summary: "First", status: { statusCategory: { key: "done" } }, assignee: { accountId: "a1", displayName: "Ana" } } }],
            nextPageToken: "t2",
          },
    // Shapes as Jira returned them on the demo site, 2026-11-12.
    "/rest/dev-status/latest/issue/summary": (q) =>
      q?.issueId !== "1"
        ? { summary: { pullrequest: { overall: { count: 0 }, byInstanceType: {} } } }
        : {
            summary: {
              pullrequest: { overall: { count: 2 }, byInstanceType: { "oAuth-abc": {}, bitbucket: {} } },
              build: { overall: { count: 1 }, byInstanceType: { "cloud-providers": {} } },
              "deployment-environment": {
                overall: { count: 1, topEnvironments: [{ title: "Staging", status: "DEPLOYED", lastUpdated: "2026-11-10T11:00:00.000+0000" }] },
                byInstanceType: { "cloud-providers": {} },
              },
            },
          },
    "/rest/dev-status/latest/issue/detail": (q) => {
      detailCalls.push(`${q?.dataType}:${q?.applicationType}`);
      if (q?.dataType === "pullrequest" && q.applicationType === "oAuth-abc")
        return { detail: [{ pullRequests: [{ id: "#7", name: "Fix", url: "https://gh/pr/7", status: "MERGED" }] }] };
      if (q?.dataType === "pullrequest") return { detail: [{ pullRequests: [{ id: "#8", name: "Docs", url: "https://bb/pr/8", status: "OPEN" }] }] };
      return {
        detail: [{ jswddBuildsData: [{ builds: [{ id: "b", displayName: "ci #1", url: "https://ci/b", state: "successful", lastUpdated: "2026-11-10T10:00:00Z" }] }] }],
      };
    },
    "/rest/api/3/issue/GL-1/remotelink": () => [
      { object: { url: `${SITE}/wiki/spaces/X/pages/1`, title: "Rollback runbook" } },
      { object: { url: "https://github.com/x/y", title: "Not confluence" } },
    ],
    "/rest/api/3/issue/GL-2/remotelink": () => [],
  });
}

describe("mappers", () => {
  it("maps status categories", () => {
    expect(mapStatusCategory("done")).toBe("done");
    expect(mapStatusCategory("indeterminate")).toBe("in_progress");
    expect(mapStatusCategory("new")).toBe("todo");
    expect(mapStatusCategory(undefined)).toBe("todo");
  });

  it("maps pull request, build and deployment states", () => {
    expect(mapPullRequestState("MERGED")).toBe("merged");
    expect(mapPullRequestState("DECLINED")).toBe("declined");
    expect(mapPullRequestState("OPEN")).toBe("open");
    expect(mapBuildState("FAILED")).toBe("failed");
    expect(mapBuildState("weird")).toBe("unknown");
    expect(mapDeploymentState("rolled_back")).toBe("rolled_back");
  });

  it("maps environment types and display names to the four tiers", () => {
    expect(mapEnvironment("production")).toBe("production");
    expect(mapEnvironment("Prod EU")).toBe("production");
    expect(mapEnvironment("pre-prod")).toBe("staging");
    expect(mapEnvironment("Staging")).toBe("staging");
    expect(mapEnvironment("QA")).toBe("testing");
    expect(mapEnvironment("aqua")).toBe("development");
    expect(mapEnvironment(undefined)).toBe("development");
  });

  it("maps the summary's top environment to a deployment on the item link", () => {
    const d = mapTopEnvironment({ title: "staging", status: "NOT_DEPLOYED", lastUpdated: "t" }, "x", "https://item");
    expect(d).toEqual({ id: "x", url: "https://item", environment: "staging", state: "failed", updatedAt: "t" });
    expect(mapTopEnvironment({ title: "prod", status: "DEPLOYED" }, "x", "u")?.state).toBe("successful");
    expect(mapTopEnvironment({ title: "prod", status: "ROLLED_BACK" }, "x", "u")?.state).toBe("rolled_back");
    expect(mapTopEnvironment({ status: "DEPLOYED" }, "x", "u")).toBeUndefined();
  });

  it("classifies document titles and keeps only Confluence links", () => {
    expect(classifyDocument("Rollback runbook")).toBe("runbook");
    expect(classifyDocument("Release notes 2.4")).toBe("release_notes");
    expect(classifyDocument("Notes")).toBe("other");
    expect(mapRemoteLink({ object: { url: "https://github.com/x", title: "t" } }, "id")).toBeUndefined();
    expect(mapRemoteLink({ object: { url: `${SITE}/wiki/a`, title: "Runbook" } }, "id")?.kind).toBe("runbook");
  });

  it("never throws on arbitrary strings", () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        mapStatusCategory(s);
        mapPullRequestState(s);
        mapBuildState(s);
        mapDeploymentState(s);
        classifyDocument(s);
      }),
    );
  });
});

describe("RestEvidenceSource", () => {
  it("builds a release across pages with evidence per item", async () => {
    const release = await new RestEvidenceSource(happyApi(), SITE).loadRelease({ versionId: "10001", projectKey: "GL" });
    expect(release.name).toBe("2.4");
    expect(release.url).toBe(`${SITE}/projects/GL/versions/10001`);
    expect(release.items.map((i) => i.key)).toEqual(["GL-1", "GL-2"]);
    const one = release.items[0]!;
    expect(one.status).toBe("done");
    expect(one.owner?.displayName).toBe("Ana");
    expect(one.pullRequests.map((p) => p.state).sort()).toEqual(["merged", "open"]);
    expect(one.builds[0]).toMatchObject({ name: "ci #1", state: "successful" });
    expect(one.deployments[0]).toMatchObject({ environment: "staging", state: "successful", url: `${SITE}/browse/GL-1` });
    expect(one.documents).toHaveLength(1);
    expect(one.documents[0]?.kind).toBe("runbook");
    expect(release.items[1]!.owner).toBeUndefined();
    // Detail is asked only for the providers the summary lists; the empty item costs no detail call.
    expect(detailCalls.sort()).toEqual(["build:cloud-providers", "pullrequest:bitbucket", "pullrequest:oAuth-abc"]);
  });

  it("feeds the engine without type or shape errors", async () => {
    const release = await new RestEvidenceSource(happyApi(), SITE).loadRelease({ versionId: "10001", projectKey: "GL" });
    const result = evaluateRelease(release);
    expect(result.items).toHaveLength(2);
  });

  it("marks an item amber, with the reason, when its evidence cannot be read, and still judges the others", async () => {
    const api = fakeApi({
      "/rest/api/3/version/1": () => ({ id: "1", name: "1.0" }),
      "/rest/api/3/search/jql": () => ({ issues: [{ id: "9", key: "GL-9", fields: { status: { statusCategory: { key: "done" } } } }] }),
      "/rest/dev-status/latest/issue/summary": () => {
        throw new Error("403");
      },
      "/rest/api/3/issue/GL-9/remotelink": () => [],
    });
    const release = await new RestEvidenceSource(api, SITE).loadRelease({ versionId: "1", projectKey: "GL" });
    const result = evaluateRelease(release);
    expect(result.items[0]?.verdict).toBe("amber");
    expect(result.items[0]?.findings.map((f) => f.rule)).toEqual(["evidence-unreadable"]);
    expect(result.items[0]?.findings[0]?.message).toContain("403");
    expect(result.evidenceOrigins).toEqual(["unreadable"]);
    expect(result.score).toBe(0);
  });

  it("fails loudly when the Jira item data itself cannot be read", async () => {
    const api = fakeApi({
      "/rest/api/3/version/1": () => ({ id: "1", name: "1.0" }),
      "/rest/api/3/search/jql": () => ({ issues: [{ id: "9", key: "GL-9", fields: {} }] }),
      "/rest/dev-status/latest/issue/summary": () => ({ summary: {} }),
      "/rest/api/3/issue/GL-9/remotelink": () => {
        throw new Error("500");
      },
    });
    await expect(new RestEvidenceSource(api, SITE).loadRelease({ versionId: "1", projectKey: "GL" })).rejects.toMatchObject({
      name: "SourceError",
      itemKey: "GL-9",
    });
  });

  it("rejects a version from another project and a non-numeric id", async () => {
    const src = new RestEvidenceSource(happyApi(), SITE);
    await expect(src.loadRelease({ versionId: "10001", projectKey: "GL", projectId: "78" })).rejects.toThrow(/not in project GL/);
    await expect(src.loadRelease({ versionId: "10001", projectKey: "GL", projectId: "77" })).resolves.toMatchObject({ name: "2.4" });
    await expect(src.loadRelease({ versionId: "1 OR project = X", projectKey: "GL" })).rejects.toBeInstanceOf(SourceError);
  });

  it("refuses a partial verdict past the item cap", async () => {
    const many = Array.from({ length: 101 }, (_, i) => ({ id: String(i), key: `GL-${i}`, fields: {} }));
    const api = fakeApi({
      "/rest/api/3/version/1": () => ({ id: "1", name: "1.0" }),
      "/rest/api/3/search/jql": () => ({ issues: many, nextPageToken: "again" }),
    });
    await expect(new RestEvidenceSource(api, SITE).loadRelease({ versionId: "1", projectKey: "GL" })).rejects.toBeInstanceOf(SourceError);
  });
});
