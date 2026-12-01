import { describe, expect, it } from "vitest";
import { evaluateRelease } from "../src/engine/index.js";
import { documentId, verdictDocument } from "../src/graph/document.js";
import { item, release } from "./fixtures.js";

describe("verdict document (GL-18)", () => {
  const rel = release([item("MOBL-1"), item("MOBL-2")], { id: "10001", name: "Mobile 2.4.0", releaseDate: "2026-12-04" });
  const result = evaluateRelease(rel);
  const doc = verdictDocument("MOBL", rel, result, "2026-11-29T10:00:00.000Z", "2026-11-28T10:00:00.000Z", "https://x.atlassian.net/projects/MOBL");

  it("has one stable id per release", () => {
    expect(doc.id).toBe(documentId("MOBL", "10001"));
    expect(doc.id).toBe("green-light:verdict:MOBL:10001");
  });
  it("carries the verdict and the planned date as text", () => {
    const text = doc["atlassian:document"].content.text;
    expect(text).toContain(result.name);
    expect(text).toContain(`(${result.verdict})`);
    expect(text).toContain("2026-12-04");
  });
  it("is visible to the whole workspace and ordered by check time", () => {
    expect(doc.permissions[0]!.accessControls[0]!.principals).toEqual([{ type: "ATLASSIAN_WORKSPACE" }]);
    expect(doc.updateSequenceNumber).toBe(Date.parse("2026-11-29T10:00:00.000Z"));
    expect(doc.displayName).toContain(result.verdict);
  });
});
