// Demo seeding web trigger. Writes synthetic builds, deployments and pull requests for the
// work items named in the request, as the app, so the release page has real Jira dev data.
// Refuses unless SEED_TOKEN is set for this environment and the caller sends it.
import { asApp, route } from '@forge/api';
import { timingSafeEqual } from 'node:crypto';

const DEMO = 'https://github.com/A-RYAN-1/green-light/blob/main/docs/demo.md';

function reply(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': ['application/json'] }, body: JSON.stringify(body) };
}

function authorised(request) {
  const want = process.env.SEED_TOKEN;
  const got = request.headers?.['x-seed-token']?.[0];
  if (!want || !got) return false;
  const a = Buffer.from(want);
  const b = Buffer.from(got);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function post(path, body) {
  const res = await asApp().requestJira(path, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

/**
 * Body: { items: [{ key, pr?: { state, title }, builds?: [{ state, at }], deployments?: [{ env, state, at }] }] }
 * State strings are the Jira API values (build: successful|failed|in_progress, deployment: successful|failed|rolled_back|in_progress,
 * pull request: OPEN|MERGED|DECLINED|DRAFT). Times are ISO 8601.
 */
export async function run(request) {
  if (!authorised(request)) return reply(404, { error: 'not found' });
  let plan;
  try {
    plan = JSON.parse(request.body ?? '{}');
  } catch {
    return reply(400, { error: 'body is not JSON' });
  }
  const items = Array.isArray(plan.items) ? plan.items : [];
  const seq = Date.now();

  const pullRequests = items
    .filter((i) => i.pr)
    .map((i, n) => ({
      id: `pr-${i.key}`,
      issueKeys: [i.key],
      updateSequenceId: seq,
      status: i.pr.state,
      title: i.pr.title ?? `${i.key} change`,
      author: { name: 'Demo Developer' },
      commentCount: 0,
      sourceBranch: `feature/${i.key.toLowerCase()}`,
      destinationBranch: 'main',
      lastUpdate: new Date().toISOString(),
      url: `${DEMO}#pr-${i.key.toLowerCase()}`,
      displayId: `#${100 + n}`,
      reviewers: [],
    }));

  const builds = items.flatMap((i) =>
    (i.builds ?? []).map((b, n) => ({
      schemaVersion: '1.0',
      pipelineId: `mobile-ci-${i.key.toLowerCase()}`,
      buildNumber: n + 1,
      updateSequenceNumber: seq,
      displayName: `mobile-ci #${n + 1}`,
      url: `${DEMO}#build-${i.key.toLowerCase()}-${n + 1}`,
      state: b.state,
      lastUpdated: b.at,
      issueKeys: [i.key],
    })),
  );

  let depSeq = 1;
  const deployments = items.flatMap((i) =>
    (i.deployments ?? []).map((d) => ({
      schemaVersion: '1.0',
      deploymentSequenceNumber: depSeq++,
      updateSequenceNumber: seq,
      associations: [{ associationType: 'issueIdOrKeys', values: [i.key] }],
      displayName: `Deploy ${i.key} to ${d.env}`,
      url: `${DEMO}#deploy-${i.key.toLowerCase()}-${d.env}`,
      description: `Demo deployment of ${i.key}`,
      lastUpdated: d.at,
      state: d.state,
      pipeline: { id: 'mobile-deploy', displayName: 'mobile-deploy', url: DEMO },
      environment: { id: `mobile-${d.env}`, displayName: d.env, type: d.env },
    })),
  );

  const out = {};
  if (pullRequests.length) {
    out.devinfo = await post(route`/rest/devinfo/0.10/bulk`, {
      repositories: [
        {
          id: 'green-light-demo-mobile',
          name: 'demo-mobile-app',
          url: DEMO,
          updateSequenceId: seq,
          commits: [],
          branches: [],
          pullRequests,
        },
      ],
      providerMetadata: { product: 'Green Light demo' },
    });
  }
  if (builds.length) out.builds = await post(route`/rest/builds/0.1/bulk`, { builds, providerMetadata: { product: 'Green Light demo CI' } });
  if (deployments.length) out.deployments = await post(route`/rest/deployments/0.1/bulk`, { deployments, providerMetadata: { product: 'Green Light demo deploys' } });
  return reply(200, out);
}
