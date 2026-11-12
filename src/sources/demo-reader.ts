// Fallback B: synthetic evidence for the seeded demo release only. Answers for an item only when it
// carries both the demo label and its gl-seed-<id> label, so real work items never get demo data.
import { DEMO_ITEMS, DEMO_LABEL, demoAnchor } from "../demo/fixture.js";
import type { DevEvidence, DevEvidenceReader, IssueRef } from "./adapter.js";
import { mapBuildState, mapDeploymentState, mapPullRequestState } from "./map.js";

export class DemoEvidenceReader implements DevEvidenceReader {
  readonly origin = "synthetic-demo" as const;

  async read(issue: IssueRef): Promise<DevEvidence | null> {
    if (!issue.labels.includes(DEMO_LABEL)) return null;
    const seed = issue.labels.find((l) => l.startsWith("gl-seed-"))?.slice("gl-seed-".length);
    const item = DEMO_ITEMS.find((i) => i.id === seed);
    if (!item) return null;
    const k = issue.key;
    return {
      pullRequests: item.pr
        ? [{ id: `pr-${k}`, title: item.pr.title, url: demoAnchor("pr", k), state: mapPullRequestState(item.pr.state) }]
        : [],
      builds: (item.builds ?? []).map((b, n) => ({
        id: `build-${k}-${n + 1}`,
        name: `mobile-ci #${n + 1}`,
        url: demoAnchor("build", k, n + 1),
        state: mapBuildState(b.state),
        updatedAt: b.at,
      })),
      deployments: (item.deployments ?? []).map((d) => ({
        id: `deploy-${k}-${d.env}`,
        url: demoAnchor("deploy", k, d.env),
        environment: d.env,
        state: mapDeploymentState(d.state),
        updatedAt: d.at,
      })),
    };
  }
}
