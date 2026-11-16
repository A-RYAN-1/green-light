import { describe, expect, it } from "vitest";
import { issueKeysIn, mergeDecision } from "../src/bitbucket/merge-check.js";
import type { ItemResult } from "../src/engine/index.js";

const f = (sev: "red" | "amber", key: string, message: string) => ({ rule: "build-failed" as const, severity: sev, itemKey: key, message, url: `https://x/${key}/${message}` });
const res = (key: string, verdict: ItemResult["verdict"], findings: ItemResult["findings"] = []): ItemResult => ({ key, summary: key, url: `https://x/${key}`, verdict, findings });

describe("issueKeysIn", () => {
  it("reads a branch name in any case", () => expect(issueKeysIn("MOBL-59-biometric-login")).toEqual(["MOBL-59"]));
  it("reads lowercase branch names", () => expect(issueKeysIn("feature/mobl-59-x")).toEqual(["MOBL-59"]));
  it("collects from several texts without repeats", () => expect(issueKeysIn("MOBL-59-a", "MOBL-60 and MOBL-59", undefined)).toEqual(["MOBL-59", "MOBL-60"]));
  it("ignores text with no key", () => expect(issueKeysIn("main", "fix typo")).toEqual([]));
});

describe("mergeDecision", () => {
  it("blocks on red and links the red evidence", () => {
    const d = mergeDecision(["M-1"], [res("M-1", "red", [f("red", "M-1", "build failed"), f("amber", "M-1", "slow")])]);
    expect(d.allowed).toBe(false);
    expect(d.verdict).toBe("red");
    expect(d.message).toContain("Blocked: M-1");
    expect(d.links).toEqual(["https://x/M-1/build failed"]);
  });
  it("one red among several blocks and names only the red key", () => {
    const d = mergeDecision(["M-1", "M-2"], [res("M-1", "green"), res("M-2", "red", [f("red", "M-2", "x")])]);
    expect(d.allowed).toBe(false);
    expect(d.message).toContain("M-2");
    expect(d.message).not.toContain("M-1");
  });
  it("allows amber with warnings", () => {
    const d = mergeDecision(["M-1"], [res("M-1", "amber", [f("amber", "M-1", "running")])]);
    expect(d).toMatchObject({ allowed: true, verdict: "amber" });
    expect(d.message).toContain("running");
  });
  it("allows green", () => expect(mergeDecision(["M-1"], [res("M-1", "green")])).toMatchObject({ allowed: true, verdict: "green" }));
  it("never passes silently with no key", () => expect(mergeDecision([], [])).toMatchObject({ allowed: true, verdict: "amber" }));
  it("reports keys Jira did not return", () => {
    const d = mergeDecision(["M-1", "M-9"], [res("M-1", "green")]);
    expect(d.unknownKeys).toEqual(["M-9"]);
  });
  it("is amber when no key resolves", () => expect(mergeDecision(["M-9"], [])).toMatchObject({ allowed: true, verdict: "amber", unknownKeys: ["M-9"] }));
});
