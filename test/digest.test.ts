import { describe, expect, it } from "vitest";
import { evaluateRelease } from "../src/engine/index.js";
import { changeSince, snapshotOf } from "../src/history/history.js";
import { digestStorage, digestTitle, shortTime } from "../src/digest/digest.js";
import { item, release } from "./fixtures.js";

const failed = (key: string) => item(key, { builds: [{ id: `${key}-b`, name: "ci", url: "https://ci/x", state: "failed", updatedAt: "2026-11-10T10:00:00Z" }] });

describe("digest", () => {
  it("names the page by release", () => expect(digestTitle("Mobile 2.4.0")).toBe("Mobile 2.4.0 release digest"));

  it("says first check, lists blockers and checks", () => {
    const r = evaluateRelease(release([failed("M-1"), item("M-2")]));
    const s = snapshotOf(r, "2026-11-22T03:30:00Z");
    const html = digestStorage(r, [s], null, "2026-12-01");
    expect(html).toContain("Not safe to ship");
    expect(html).toContain("First check");
    expect(html).toContain("M-1");
    expect(html).toContain("2026-11-22 03:30 UTC");
    expect(html).toContain("Planned release date: 2026-12-01");
  });

  it("reports what changed and puts the newest check first", () => {
    const a = evaluateRelease(release([failed("M-1")]));
    const b = evaluateRelease(release([item("M-1")]));
    const sa = snapshotOf(a, "t1");
    const sb = snapshotOf(b, "t2");
    const html = digestStorage(b, [sa, sb], changeSince(sa, sb));
    expect(html).toContain("M-1 got better (red to green): -build-failed");
    expect(html.indexOf("t2")).toBeLessThan(html.indexOf("t1"));
  });

  it("escapes markup in text", () => {
    const r = evaluateRelease(release([item("M-1", { summary: "<b>x</b> & y" })]));
    expect(digestStorage(r, [snapshotOf(r, "t")], null)).not.toContain("<b>x</b>");
  });

  it("says no change when nothing moved", () => {
    const r = evaluateRelease(release([item("M-1")]));
    const s = snapshotOf(r, "t1");
    expect(digestStorage(r, [s, s], changeSince(s, s))).toContain("No change.");
  });

  it("shows the newest 7 checks with short dates", () => {
    const r = evaluateRelease(release([item("M-1")]));
    const hist = Array.from({ length: 12 }, (_, i) => snapshotOf(r, `2026-11-${10 + i}T0${i % 10}:30:01.665Z`));
    const html = digestStorage(r, hist, null);
    expect(html.match(/<tr><td>/g)).toHaveLength(7);
    expect(html).toContain("2026-11-21 01:30 UTC");
    expect(html).not.toContain("2026-11-10 00:30 UTC");
    expect(shortTime("not a date")).toBe("not a date");
  });
});
