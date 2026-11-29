import { describe, expect, it } from "vitest";
import { evaluateRelease } from "../src/engine/index.js";
import { appendSnapshot, snapshotOf } from "../src/history/history.js";
import { forecastRelease } from "../src/history/forecast.js";
import { item, release } from "./fixtures.js";

const failed = (key: string) => item(key, { builds: [{ id: `${key}-b`, name: "ci", url: "https://ci/x", state: "failed", updatedAt: "2026-11-10T10:00:00Z" }] });
const snap = (items: ReturnType<typeof item>[], at: string) => snapshotOf(evaluateRelease(release(items)), at);
const hist = (...s: ReturnType<typeof snap>[]) => s.reduce<ReturnType<typeof snap>[]>((h, x) => appendSnapshot(h, x), []);

const NOW = new Date("2026-11-20T12:00:00Z");

describe("forecastRelease", () => {
  it("has no history to read", () => {
    expect(forecastRelease([], NOW, "2026-11-25")).toMatchObject({ outlook: "no-history", openCount: 0 });
  });

  it("is ready when every item is green", () => {
    const h = hist(snap([item("M-1"), item("M-2")], "2026-11-20T10:00:00Z"));
    expect(forecastRelease(h, NOW, "2026-11-25").outlook).toBe("ready");
  });

  it("will not give a pace from one check", () => {
    const h = hist(snap([failed("M-1"), item("M-2")], "2026-11-20T10:00:00Z"));
    const f = forecastRelease(h, NOW, "2026-11-25");
    expect(f.outlook).toBe("no-history");
    expect(f.clearPerDay).toBeNull();
    expect(f.open.map((o) => o.key)).toEqual(["M-1"]);
  });

  it("is on track when the pace clears the open items well before the date", () => {
    const h = hist(
      snap([failed("M-1"), failed("M-2"), failed("M-3"), failed("M-4")], "2026-11-16T12:00:00Z"),
      snap([failed("M-1"), item("M-2"), item("M-3"), item("M-4")], "2026-11-20T12:00:00Z"),
    );
    const f = forecastRelease(h, NOW, "2026-11-30");
    expect(f.clearPerDay).toBe(0.75);
    expect(f.estimatedClear).toBe("2026-11-21");
    expect(f.outlook).toBe("on-track");
  });

  it("will miss when the estimate falls after the date", () => {
    const h = hist(
      snap([failed("M-1"), failed("M-2"), failed("M-3")], "2026-11-10T12:00:00Z"),
      snap([failed("M-1"), failed("M-2"), item("M-3")], "2026-11-20T12:00:00Z"),
    );
    const f = forecastRelease(h, NOW, "2026-11-22");
    expect(f.estimatedClear).toBe("2026-12-10");
    expect(f.outlook).toBe("will-miss");
  });

  it("will miss when nothing was cleared and a date is set", () => {
    const h = hist(snap([failed("M-1")], "2026-11-15T12:00:00Z"), snap([failed("M-1"), failed("M-2")], "2026-11-20T12:00:00Z"));
    const f = forecastRelease(h, NOW, "2026-11-25");
    expect(f.outlook).toBe("will-miss");
    expect(f.estimatedClear).toBeNull();
  });

  it("is overdue after the date with open items", () => {
    const h = hist(snap([failed("M-1")], "2026-11-20T10:00:00Z"));
    const f = forecastRelease(h, NOW, "2026-11-18");
    expect(f.outlook).toBe("overdue");
    expect(f.daysLeft).toBe(-2);
    expect(f.reason).toContain("2 days ago");
  });

  it("names items that keep flipping and marks the forecast at risk", () => {
    const h = hist(
      snap([failed("M-1"), failed("M-2"), failed("M-3"), failed("M-4")], "2026-11-16T12:00:00Z"),
      snap([item("M-1"), failed("M-2"), failed("M-3"), failed("M-4")], "2026-11-17T12:00:00Z"),
      snap([failed("M-1"), item("M-2"), item("M-3"), item("M-4")], "2026-11-18T12:00:00Z"),
      snap([item("M-1"), item("M-2"), item("M-3"), failed("M-4")], "2026-11-20T12:00:00Z"),
    );
    const f = forecastRelease(h, NOW, "2026-12-30");
    expect(f.flippers[0]).toEqual({ key: "M-1", flips: 3 });
    expect(f.outlook).toBe("at-risk");
    expect(f.reason).toContain("M-1");
  });

  it("says how long an open item has been open and puts red first", () => {
    const h = hist(
      snap([failed("M-1"), item("M-2")], "2026-11-16T12:00:00Z"),
      snap([failed("M-1"), failed("M-2")], "2026-11-18T12:00:00Z"),
    );
    const f = forecastRelease(h, NOW, null);
    expect(f.open.find((o) => o.key === "M-1")!.openSince).toBe("2026-11-16T12:00:00Z");
    expect(f.open.find((o) => o.key === "M-2")!.openSince).toBe("2026-11-18T12:00:00Z");
    expect(f.daysLeft).toBeNull();
  });
});
