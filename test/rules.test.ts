import { describe, expect, it } from "vitest";
import { evaluateRelease } from "../src/engine/index.js";
import { item, release } from "./fixtures.js";

function rules(r: ReturnType<typeof evaluateRelease>): string[] {
  return [...r.releaseFindings, ...r.items.flatMap((i) => i.findings)].map((f) => f.rule).sort();
}

describe("evaluateRelease", () => {
  it("is green when every item has merged, built and deployed code and a runbook exists", () => {
    const r = evaluateRelease(release([item("GL-1"), item("GL-2")]));
    expect(r.verdict).toBe("green");
    expect(r.score).toBe(100);
    expect(rules(r)).toEqual([]);
  });

  it("flags a Done item whose pull request is still open as red", () => {
    const r = evaluateRelease(
      release([item("GL-1", { pullRequests: [{ id: "p", title: "Add retry", url: "u", state: "open" }], deployments: [] })]),
    );
    expect(r.verdict).toBe("red");
    expect(rules(r)).toEqual(["done-pr-not-merged"]);
    expect(r.items[0]?.findings[0]?.message).toContain('"Add retry" is not merged');
  });

  it("marks a Done item with no code as amber", () => {
    const r = evaluateRelease(release([item("GL-1", { pullRequests: [], builds: [], deployments: [] })]));
    expect(r.verdict).toBe("amber");
    expect(rules(r)).toEqual(["done-no-code"]);
  });

  it("marks merged code on an item that is not Done as amber", () => {
    const r = evaluateRelease(release([item("GL-1", { status: "in_progress" })]));
    expect(rules(r)).toEqual(["merged-not-done"]);
  });

  it("uses the latest build only", () => {
    const builds = [
      { id: "b1", name: "ci", url: "u1", state: "failed" as const, updatedAt: "2026-11-10T09:00:00Z" },
      { id: "b2", name: "ci", url: "u2", state: "successful" as const, updatedAt: "2026-11-10T10:00:00Z" },
    ];
    expect(evaluateRelease(release([item("GL-1", { builds })])).verdict).toBe("green");
    expect(evaluateRelease(release([item("GL-1", { builds: [...builds].reverse() })])).verdict).toBe("green");
    const failedLast = builds.map((b) => (b.id === "b2" ? { ...b, state: "failed" as const } : b));
    expect(rules(evaluateRelease(release([item("GL-1", { builds: failedLast })])))).toEqual(["build-failed"]);
  });

  it("marks a running build as amber", () => {
    const builds = [{ id: "b", name: "ci", url: "u", state: "in_progress" as const, updatedAt: "2026-11-10T10:00:00Z" }];
    expect(rules(evaluateRelease(release([item("GL-1", { builds })])))).toEqual(["build-running"]);
  });

  it("needs merged code to reach the pre-release environment", () => {
    const deployments = [{ id: "d", url: "u", environment: "testing" as const, state: "successful" as const, updatedAt: "2026-11-10T10:00:00Z" }];
    expect(rules(evaluateRelease(release([item("GL-1", { deployments })])))).toEqual(["not-deployed"]);
  });

  it("counts production as past staging", () => {
    const deployments = [{ id: "d", url: "u", environment: "production" as const, state: "successful" as const, updatedAt: "2026-11-10T10:00:00Z" }];
    expect(evaluateRelease(release([item("GL-1", { deployments })])).verdict).toBe("green");
  });

  it("flags a failed or rolled back latest deployment as red", () => {
    for (const state of ["failed", "rolled_back"] as const) {
      const deployments = [
        { id: "d1", url: "u", environment: "staging" as const, state: "successful" as const, updatedAt: "2026-11-10T10:00:00Z" },
        { id: "d2", url: "u", environment: "staging" as const, state, updatedAt: "2026-11-10T12:00:00Z" },
      ];
      expect(rules(evaluateRelease(release([item("GL-1", { deployments })])))).toEqual(["deployment-failed"]);
    }
  });

  it("warns when the owner is away on release day", () => {
    const owner = { id: "u1", displayName: "Asha", awayDays: ["2026-12-01"] };
    expect(rules(evaluateRelease(release([item("GL-1", { owner })])))).toEqual(["owner-away"]);
    expect(evaluateRelease(release([item("GL-1", { owner })], { releaseDate: "2026-12-02" })).verdict).toBe("green");
  });

  it("requires a runbook when the policy says so, on the release or on an item", () => {
    expect(rules(evaluateRelease(release([item("GL-1")], { documents: [] })))).toEqual(["no-runbook"]);
    const withItemRunbook = item("GL-1", { documents: [{ id: "r", title: "Runbook", url: "u", kind: "runbook" }] });
    expect(evaluateRelease(release([withItemRunbook], { documents: [] })).verdict).toBe("green");
    const relaxed = release([item("GL-1")], { documents: [], policy: { preReleaseEnvironment: "staging", requireRunbook: false } });
    expect(evaluateRelease(relaxed).verdict).toBe("green");
  });

  it("calls an empty release amber with score 0", () => {
    const r = evaluateRelease(release([]));
    expect(r.verdict).toBe("amber");
    expect(r.score).toBe(0);
    expect(rules(r)).toEqual(["empty-release"]);
  });

  it("sorts items red first and reports counts and score", () => {
    const r = evaluateRelease(
      release([
        item("GL-3"),
        item("GL-1", { status: "in_progress" }),
        item("GL-2", { pullRequests: [{ id: "p", title: "t", url: "u", state: "open" }], deployments: [] }),
      ]),
    );
    expect(r.items.map((i) => `${i.key}:${i.verdict}`)).toEqual(["GL-2:red", "GL-1:amber", "GL-3:green"]);
    expect(r.counts).toEqual({ green: 1, amber: 1, red: 1 });
    expect(r.score).toBe(33);
  });

  it("flags unfinished work with nothing merged, so an in-progress item is never green", () => {
    const r = evaluateRelease(
      release([item("GL-1", { status: "in_progress", statusName: "Testing", pullRequests: [], builds: [], deployments: [] })]),
    );
    expect(r.items[0]?.verdict).toBe("amber");
    expect(r.items[0]?.findings.map((f) => [f.rule, f.message])).toEqual([["not-done", "GL-1 is not Done (status Testing) and has no merged code"]]);
  });

  it("lists a Done item's unmerged pull requests in the same order whatever the input order, even with equal ids (seed 598721118)", () => {
    const pr = (url: string) => ({ id: "same", title: " ", url, state: "draft" as const });
    const a = item("M-1", { status: "done", pullRequests: [pr("http://a.aa"), pr("http://a.ab")] });
    const b = item("M-1", { status: "done", pullRequests: [pr("http://a.ab"), pr("http://a.aa")] });
    expect(evaluateRelease(release([a]))).toEqual(evaluateRelease(release([b])));
  });
});
