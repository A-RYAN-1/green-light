import { describe, expect, it } from "vitest";
import { DEMO_ITEMS } from "../src/demo/fixture.js";
import { chunk, demoGraphObjects, REPOSITORY_ID } from "../src/connector/index.js";

const NOW = "2026-11-14T10:00:00.000Z";
const KEYS = { a: "MOBL-58", b: "MOBL-59", c: "MOBL-60", d: "MOBL-61", e: "MOBL-62", f: "MOBL-63", g: "MOBL-64" };

describe("demoGraphObjects", () => {
  const objects = demoGraphObjects(KEYS, NOW);
  const builds = objects.filter((o) => "atlassian:build" in o);
  const deployments = objects.filter((o) => "atlassian:deployment" in o);

  it("has one pull request object per fixture pull request", () => {
    const prs = objects.filter((o) => "atlassian:pull-request" in o);
    expect(prs).toHaveLength(DEMO_ITEMS.filter((i) => i.pr).length);
    for (const o of prs) {
      const a = o["atlassian:pull-request"] as { status: string; reviewers: unknown[]; sourceBranch: string };
      expect(["open", "merged", "declined", "draft"]).toContain(a.status);
      expect(a.reviewers).toEqual([]);
      expect(o.containerKey?.value.repositoryId).toBe(REPOSITORY_ID);
    }
  });

  it("has one build and one deployment object per fixture entry, plus the repository", () => {
    expect(builds).toHaveLength(DEMO_ITEMS.reduce((n, i) => n + (i.builds?.length ?? 0), 0));
    expect(deployments).toHaveLength(DEMO_ITEMS.reduce((n, i) => n + (i.deployments?.length ?? 0), 0));
    expect(objects.filter((o) => "atlassian:repository" in o)).toHaveLength(1);
  });

  it("links every build and deployment to its Jira key", () => {
    for (const o of objects.filter((x) => x.associations)) {
      expect(o.associations?.set).toEqual([{ associationType: "issueIdOrKeys", values: [expect.stringMatching(/^MOBL-\d+$/)] }]);
    }
  });

  it("gives builds the repository container and the required fields", () => {
    for (const o of builds) {
      expect(o.containerKey).toEqual({ type: "atlassian:repository", value: { repositoryId: REPOSITORY_ID } });
      const a = o["atlassian:build"] as { pipelineId: string; buildNumber: number; state: string };
      expect(a.pipelineId).toBeTruthy();
      expect(["SUCCESSFUL", "FAILED", "IN_PROGRESS"]).toContain(a.state);
    }
  });

  it("labels everything synthetic and uses unique ids", () => {
    for (const o of objects) expect(o.displayName).toContain("synthetic demo");
    const ids = objects.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("skips seeds that have no Jira key", () => {
    const some = demoGraphObjects({ g: "MOBL-64" }, NOW).filter((o) => o.associations);
    expect(some.every((o) => o.associations?.set[0]?.values[0] === "MOBL-64")).toBe(true);
  });

  it("uses a time-based sequence so a re-sync replaces older objects", () => {
    const later = demoGraphObjects(KEYS, "2026-11-14T11:00:00.000Z");
    expect(later[1]!.updateSequenceNumber).toBeGreaterThan(objects[1]!.updateSequenceNumber);
  });
});

describe("chunk", () => {
  it("splits into batches of at most 100", () => {
    expect(chunk(Array.from({ length: 250 }, (_, i) => i)).map((c) => c.length)).toEqual([100, 100, 50]);
  });
});
