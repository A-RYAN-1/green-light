import type { Release, WorkItem } from "../src/engine/index.js";

export function item(key: string, over: Partial<WorkItem> = {}): WorkItem {
  return {
    key,
    summary: `Summary of ${key}`,
    url: `https://example.atlassian.net/browse/${key}`,
    status: "done",
    pullRequests: [{ id: `${key}-pr`, title: `PR for ${key}`, url: `https://bitbucket.org/x/pr/${key}`, state: "merged" }],
    builds: [{ id: `${key}-b1`, name: "ci", url: `https://ci/${key}`, state: "successful", updatedAt: "2026-11-10T10:00:00Z" }],
    deployments: [{ id: `${key}-d1`, url: `https://deploy/${key}`, environment: "staging", state: "successful", updatedAt: "2026-11-10T11:00:00Z" }],
    documents: [],
    ...over,
  };
}

export function release(items: WorkItem[], over: Partial<Release> = {}): Release {
  return {
    id: "10001",
    name: "2.4",
    url: "https://example.atlassian.net/projects/GL/versions/10001",
    releaseDate: "2026-12-01",
    items,
    documents: [{ id: "doc-1", title: "Rollback runbook", url: "https://example.atlassian.net/wiki/runbook", kind: "runbook" }],
    policy: { preReleaseEnvironment: "staging", requireRunbook: true },
    ...over,
  };
}
