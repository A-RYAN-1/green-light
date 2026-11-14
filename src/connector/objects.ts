// Teamwork Graph connector objects: the demo release's builds and deployments, shaped for
// graph.setObjects. Pure (no platform calls) so it is unit tested. Every object is labelled
// "(synthetic demo)" in its display name and links to docs/demo.md, so evidence read back from the
// graph is never mistaken for a real pipeline.
import { DEMO_ITEMS, demoAnchor, type DemoBuildState, type DemoDeployState, type DemoEnv, type DemoPrState } from "../demo/fixture.js";

export const REPOSITORY_ID = "green-light-demo-mobile";
const REPO_URL = "https://github.com/A-RYAN-1/green-light/blob/main/docs/demo.md";
const SCHEMA = "2.0";

type Permissions = { accessControls: Array<{ principals: Array<{ type: "ATLASSIAN_WORKSPACE" }> }> };

export interface GraphObject {
  schemaVersion: string;
  id: string;
  updateSequenceNumber: number;
  displayName: string;
  url: string;
  description?: string;
  createdAt: string;
  lastUpdatedAt: string;
  permissions: Permissions[];
  containerKey?: { type: "atlassian:repository"; value: Record<string, string> };
  associations?: { lastUpdatedAt: string; set: Array<{ associationType: string; values: string[] }> };
  [attribute: `atlassian:${string}`]: unknown;
}

const PERMISSIONS: Permissions[] = [{ accessControls: [{ principals: [{ type: "ATLASSIAN_WORKSPACE" }] }] }];

const BUILD_STATE: Record<DemoBuildState, string> = { successful: "SUCCESSFUL", failed: "FAILED", in_progress: "IN_PROGRESS" };
const DEPLOY_STATE: Record<DemoDeployState, string> = {
  successful: "SUCCESSFUL",
  failed: "FAILED",
  rolled_back: "ROLLED_BACK",
  in_progress: "IN_PROGRESS",
};
const ENV_TYPE: Record<DemoEnv, string> = {
  development: "DEVELOPMENT",
  testing: "TESTING",
  staging: "STAGING",
  production: "PRODUCTION",
};

const PR_STATUS: Record<DemoPrState, string> = { OPEN: "open", MERGED: "merged", DECLINED: "declined", DRAFT: "draft" };

const containerKey = { type: "atlassian:repository" as const, value: { repositoryId: REPOSITORY_ID } };

/** The repository the builds belong to; the connector sends it with them. */
export function repositoryObject(now: string): GraphObject {
  return {
    schemaVersion: SCHEMA,
    id: REPOSITORY_ID,
    updateSequenceNumber: 1,
    displayName: "mobile (synthetic demo)",
    url: REPO_URL,
    createdAt: now,
    lastUpdatedAt: now,
    permissions: PERMISSIONS,
    "atlassian:repository": { name: "mobile" },
  };
}

function link(key: string, at: string) {
  return { lastUpdatedAt: at, set: [{ associationType: "issueIdOrKeys", values: [key] }] };
}

/**
 * Builds and deployments of the seeded items, linked to their Jira work items. `keysBySeed` maps
 * the seed id ("a") to the Jira key the seed script created ("MOBL-58"). Items without a key are skipped.
 * `updateSequenceNumber` is time-based so a re-sync always replaces the older object.
 */
export function demoGraphObjects(keysBySeed: Record<string, string>, now: string): GraphObject[] {
  const seq = Date.parse(now);
  const out: GraphObject[] = [repositoryObject(now)];
  for (const item of DEMO_ITEMS) {
    const key = keysBySeed[item.id];
    if (!key) continue;
    if (item.pr) {
      out.push({
        schemaVersion: SCHEMA,
        id: `pullRequest/${key}`,
        updateSequenceNumber: seq,
        displayName: `${item.pr.title} (synthetic demo)`,
        url: demoAnchor("pr", key),
        createdAt: now,
        lastUpdatedAt: now,
        containerKey,
        permissions: PERMISSIONS,
        associations: link(key, now),
        "atlassian:pull-request": {
          title: `${item.pr.title} (synthetic demo)`,
          displayId: `#${key}`,
          status: PR_STATUS[item.pr.state],
          sourceBranch: `feature/${key.toLowerCase()}`,
          destinationBranch: "main",
          reviewers: [],
        },
      });
    }
    (item.builds ?? []).forEach((b, n) => {
      out.push({
        schemaVersion: SCHEMA,
        id: `pipelineId/mobile-ci/buildId/${key}-${n + 1}`,
        updateSequenceNumber: seq,
        displayName: `mobile-ci #${n + 1} for ${key} (synthetic demo)`,
        url: demoAnchor("build", key, n + 1),
        createdAt: b.at,
        lastUpdatedAt: b.at,
        containerKey,
        permissions: PERMISSIONS,
        associations: link(key, now),
        "atlassian:build": { pipelineId: `mobile-ci-${key}`, buildNumber: n + 1, state: BUILD_STATE[b.state] },
      });
    });
    (item.deployments ?? []).forEach((d, n) => {
      out.push({
        schemaVersion: SCHEMA,
        id: `pipelineId/mobile-deploy/environmentId/${d.env}/deploymentSequenceNumber/${key}-${n + 1}`,
        updateSequenceNumber: seq,
        displayName: `${key} to ${d.env} (synthetic demo)`,
        url: demoAnchor("deploy", key, d.env),
        createdAt: d.at,
        lastUpdatedAt: d.at,
        description: `Synthetic demo deployment of ${key} to ${d.env}`,
        permissions: PERMISSIONS,
        associations: link(key, now),
        "atlassian:deployment": {
          deploymentSequenceNumber: n + 1,
          state: DEPLOY_STATE[d.state],
          pipeline: { id: `mobile-deploy-${key}`, displayName: "mobile-deploy", url: REPO_URL },
          environment: { id: d.env, displayName: d.env, type: ENV_TYPE[d.env] },
        },
      });
    });
  }
  return out;
}

/** setObjects takes at most 100 objects per request. */
export function chunk<T>(items: T[], size = 100): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
