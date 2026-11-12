import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { evaluateRelease } from "../src/engine/index.js";
import {
  RestEvidenceSource,
  SourceError,
  classifyDocument,
  mapBuildState,
  mapDeploymentState,
  mapPullRequestState,
  mapRemoteLink,
  mapStatusCategory,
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

function happyApi(): JiraApi {
  return fakeApi({
    "/rest/api/3/version/10001": () => ({ id: "10001", name: "2.4", releaseDate: "2026-12-01" }),
    "/rest/api/3/search/jql": (q) =>
      q?.nextPageToken
        ? { issues: [{ id: "2", key: "GL-2", fields: { summary: "Second", status: { statusCategory: { key: "indeterminate" } }, assignee: null } }] }
        : {
            issues: [{ id: "1", key: "GL-1", fields: { summary: "First", status: { statusCategory: { key: "done" } }, assignee: { accountId: "a1", displayName: "Ana" } } }],
            nextPageToken: "t2",
          },
    "/rest/dev-status/latest/issue/detail": (q) => {
      if (q?.issueId !== "1") return { detail: [] };
      if (q.dataType === "pullrequest") return { detail: [{ pullRequests: [{ id: "#7", name: "Fix", url: "https://bb/pr/7", status: "MERGED" }] }] };
      if (q.dataType === "build") return { detail: [{ builds: [{ id: "b", name: "ci", url: "https://ci/b", state: "successful", lastUpdated: "2026-11-10T10:00:00Z" }] }] };
      return { detail: [{ deployments: [{ id: "d", url: "https://d/1", state: "successful", environment: { type: "staging" }, lastUpdated: "2026-11-10T11:00:00Z" }] }] };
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
    expect(one.pullRequests).toHaveLength(1);
    expect(one.builds[0]?.state).toBe("successful");
    expect(one.deployments[0]?.environment).toBe("staging");
    expect(one.documents).toHaveLength(1);
    expect(one.documents[0]?.kind).toBe("runbook");
    expect(release.items[1]!.owner).toBeUndefined();
  });

  it("feeds the engine without type or shape errors", async () => {
    const release = await new RestEvidenceSource(happyApi(), SITE).loadRelease({ versionId: "10001", projectKey: "GL" });
    const result = evaluateRelease(release);
    expect(result.items).toHaveLength(2);
  });

  it("fails loudly when one item's evidence cannot be read", async () => {
    const api = fakeApi({
      "/rest/api/3/version/1": () => ({ id: "1", name: "1.0" }),
      "/rest/api/3/search/jql": () => ({ issues: [{ id: "9", key: "GL-9", fields: {} }] }),
      "/rest/dev-status/latest/issue/detail": () => {
        throw new Error("403");
      },
      "/rest/api/3/issue/GL-9/remotelink": () => [],
    });
    await expect(new RestEvidenceSource(api, SITE).loadRelease({ versionId: "1", projectKey: "GL" })).rejects.toMatchObject({
      name: "SourceError",
      itemKey: "GL-9",
    });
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
