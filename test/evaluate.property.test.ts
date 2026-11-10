import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  evaluateRelease,
  type Build,
  type Deployment,
  type DocumentKind,
  type Environment,
  type StatusCategory,
  type PullRequest,
  type Release,
  type Verdict,
  type WorkItem,
} from "../src/engine/index.js";

const RANK: Record<Verdict, number> = { green: 0, amber: 1, red: 2 };

const isoTime = fc
  .integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2026, 11, 31) })
  .map((ms) => new Date(ms).toISOString());

const day = fc.constantFrom("2026-12-01", "2026-12-02", "2026-12-03");

const pr: fc.Arbitrary<PullRequest> = fc.record({
  id: fc.uuid(),
  title: fc.string({ minLength: 1, maxLength: 20 }),
  url: fc.webUrl(),
  state: fc.constantFrom("draft", "open", "merged", "declined"),
});

const build: fc.Arbitrary<Build> = fc.record({
  id: fc.uuid(),
  name: fc.constantFrom("ci", "e2e"),
  url: fc.webUrl(),
  state: fc.constantFrom("successful", "failed", "in_progress", "unknown"),
  updatedAt: isoTime,
});

const deployment: fc.Arbitrary<Deployment> = fc.record({
  id: fc.uuid(),
  url: fc.webUrl(),
  environment: fc.constantFrom("development", "testing", "staging", "production"),
  state: fc.constantFrom("successful", "failed", "in_progress", "rolled_back"),
  updatedAt: isoTime,
});

const workItem = (key: string): fc.Arbitrary<WorkItem> =>
  fc.record({
    key: fc.constant(key),
    summary: fc.string({ maxLength: 30 }),
    url: fc.constant(`https://example.atlassian.net/browse/${key}`),
    status: fc.constantFrom<StatusCategory>("todo", "in_progress", "done"),
    pullRequests: fc.array(pr, { maxLength: 3 }),
    builds: fc.array(build, { maxLength: 3 }),
    deployments: fc.array(deployment, { maxLength: 3 }),
    documents: fc.array(
      fc.record({
        id: fc.uuid(),
        title: fc.string({ maxLength: 10 }),
        url: fc.webUrl(),
        kind: fc.constantFrom<DocumentKind>("runbook", "release_notes", "design", "other"),
      }),
      { maxLength: 2 },
    ),
  }).chain((base) =>
    fc.option(fc.record({ id: fc.uuid(), displayName: fc.string({ minLength: 1, maxLength: 10 }), awayDays: fc.array(day, { maxLength: 2 }) }), { nil: undefined })
      .map((owner) => (owner === undefined ? base : { ...base, owner })),
  );

const releaseArb: fc.Arbitrary<Release> = fc
  .integer({ min: 0, max: 6 })
  .chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => workItem(`GL-${i + 1}`))))
  .chain((items) =>
    fc.record({
      id: fc.constant("10001"),
      name: fc.constant("2.4"),
      url: fc.constant("https://example.atlassian.net/versions/10001"),
      releaseDate: day,
      items: fc.constant(items as WorkItem[]),
      documents: fc.constant([]),
      policy: fc.record({
        preReleaseEnvironment: fc.constantFrom<Environment>("testing", "staging", "production"),
        requireRunbook: fc.boolean(),
      }),
    }),
  );

function shuffle<T>(xs: T[], seed: number): T[] {
  const out = [...xs];
  let s = seed;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

describe("evaluateRelease properties", () => {
  it("release verdict is the worst of every item verdict and every release finding", () => {
    fc.assert(
      fc.property(releaseArb, (rel) => {
        const r = evaluateRelease(rel);
        const all = [...r.items.map((i) => i.verdict), ...r.releaseFindings.map((f) => f.severity)];
        const expected = all.reduce<Verdict>((a, b) => (RANK[b] > RANK[a] ? b : a), "green");
        expect(r.verdict).toBe(expected);
      }),
    );
  });

  it("an item is green exactly when it has no findings", () => {
    fc.assert(
      fc.property(releaseArb, (rel) => {
        for (const i of evaluateRelease(rel).items) {
          expect(i.verdict === "green").toBe(i.findings.length === 0);
        }
      }),
    );
  });

  it("counts add up, score matches the green share, items are sorted red first", () => {
    fc.assert(
      fc.property(releaseArb, (rel) => {
        const r = evaluateRelease(rel);
        expect(r.counts.green + r.counts.amber + r.counts.red).toBe(rel.items.length);
        expect(r.score).toBe(rel.items.length === 0 ? 0 : Math.floor((r.counts.green * 100) / rel.items.length));
        for (let k = 1; k < r.items.length; k++) {
          expect(RANK[r.items[k - 1]!.verdict]).toBeGreaterThanOrEqual(RANK[r.items[k]!.verdict]);
        }
      }),
    );
  });

  it("every finding points at a known item and carries a message and a link", () => {
    fc.assert(
      fc.property(releaseArb, (rel) => {
        const keys = new Set(rel.items.map((i) => i.key));
        const r = evaluateRelease(rel);
        for (const i of r.items) {
          for (const f of i.findings) {
            expect(f.itemKey).toBe(i.key);
            expect(keys.has(f.itemKey!)).toBe(true);
            expect(f.message.length).toBeGreaterThan(0);
            expect(f.url.length).toBeGreaterThan(0);
          }
        }
      }),
    );
  });

  it("the result does not depend on the order of items or of their evidence", () => {
    fc.assert(
      fc.property(releaseArb, fc.integer({ min: 1, max: 1_000_000 }), (rel, seed) => {
        const shuffled: Release = {
          ...rel,
          items: shuffle(rel.items, seed).map((i) => ({
            ...i,
            pullRequests: shuffle(i.pullRequests, seed + 1),
            builds: shuffle(i.builds, seed + 2),
            deployments: shuffle(i.deployments, seed + 3),
          })),
        };
        expect(evaluateRelease(shuffled)).toEqual(evaluateRelease(rel));
      }),
    );
  });

  // An added item that links the rollback runbook may clear the release-level no-runbook
  // finding, so that is the one way a new item can improve the verdict; it is excluded here.
  it("adding an item without a runbook never makes the release verdict better", () => {
    fc.assert(
      fc.property(releaseArb, workItem("GL-99"), (rel, raw) => {
        const extra = { ...raw, documents: raw.documents.filter((d) => d.kind !== "runbook") };
        const before = evaluateRelease(rel);
        const after = evaluateRelease({ ...rel, items: [...rel.items, extra] });
        if (rel.items.length > 0) {
          expect(RANK[after.verdict]).toBeGreaterThanOrEqual(RANK[before.verdict]);
        }
      }),
    );
  });
});
