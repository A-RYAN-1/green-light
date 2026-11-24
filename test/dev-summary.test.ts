import { describe, expect, it } from "vitest";
import { DevSummaryReader, mapDevSummary, parseDevSummary, type JiraApi } from "../src/sources/index.js";

// MOBL-61 as Jira returned it on 2026-11-19: merged pull request, one failed and one successful run, staging failed.
const VALUE =
  '{pullrequest={dataType=pullrequest, state=MERGED, stateCount=1}, build={count=2, dataType=build, failedBuildCount=1, successfulBuildCount=1, unknownBuildCount=0}, deployment-environment={dataType=deployment-environment, successfulCount=0, topEnvironments=[{lastUpdated=2026-11-19T12:59:59.000+0000, id=0, position=0, title=staging, projectId=0, status=NOT_DEPLOYED}]}, json={"cachedValue":{"errors":[],"summary":{"pullrequest":{"overall":{"count":1,"lastUpdated":"2026-11-19T08:03:18.000-0500","stateCount":1,"state":"MERGED","dataType":"pullrequest","open":false}},"build":{"overall":{"count":2,"lastUpdated":"2026-11-19T08:04:05.000-0500","failedBuildCount":1,"successfulBuildCount":1,"unknownBuildCount":0,"dataType":"build"}},"deployment-environment":{"overall":{"count":1,"lastUpdated":"2026-11-19T07:59:59.000-0500","topEnvironments":[{"lastUpdated":"2026-11-19T12:59:59.000+0000","id":0,"position":0,"title":"staging","projectId":0,"status":"NOT_DEPLOYED"}],"dataType":"deployment-environment"}}}},"isStale":true}}';
const ref = { id: "66403", key: "MOBL-61", url: "https://x.atlassian.net/browse/MOBL-61", labels: [] };

describe("Development summary", () => {
  it("maps the real MOBL-61 summary: merged PR, a failed build last, staging failed, every link to the work item", () => {
    const e = mapDevSummary(parseDevSummary(VALUE), ref);
    expect(e.pullRequests).toHaveLength(1);
    expect(e.pullRequests[0]!.state).toBe("merged");
    expect(e.builds.map((b) => b.state)).toEqual(["successful", "failed"]);
    expect(e.deployments).toHaveLength(1);
    expect(e.deployments[0]).toMatchObject({ environment: "staging", state: "failed" });
    for (const x of [...e.pullRequests, ...e.builds, ...e.deployments]) expect(x.url).toBe(ref.url);
  });

  it("the engine sees the failed build as the latest one, so the item is red (MOBL-60, 2026-11-24)", () => {
    const e = mapDevSummary(parseDevSummary(VALUE), ref);
    const ids = e.builds.map((b) => b.id).sort();
    expect(e.builds.find((b) => b.id === ids[ids.length - 1])!.state).toBe("failed");
  });

  it("gives empty evidence for an item with nothing attached, and rejects an unknown shape", () => {
    expect(mapDevSummary(parseDevSummary("{}"), ref)).toEqual({ pullRequests: [], builds: [], deployments: [] });
    expect(() => parseDevSummary("something else")).toThrow(/unexpected shape/);
  });

  it("finds the field once and reads it for an issue", async () => {
    const calls: string[] = [];
    const api: JiraApi = {
      async getJson<T>(path: string): Promise<T> {
        calls.push(path);
        if (path === "/rest/api/3/field") return [{ id: "customfield_10000", schema: { custom: "x:devsummarycf" } }] as T;
        return { fields: { customfield_10000: VALUE } } as T;
      },
    };
    const r = new DevSummaryReader(api);
    await r.read(ref);
    await r.read({ ...ref, key: "MOBL-62" });
    expect(calls.filter((c) => c === "/rest/api/3/field")).toHaveLength(1);
  });
});
