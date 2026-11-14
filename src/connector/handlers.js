// graph:connector handlers. onConnectionChange stores the connection id and runs a first sync; the
// scheduled trigger re-syncs. The sync writes the demo release's builds and deployments into
// Teamwork Graph, linked to their Jira work items, so the release page reads them back from the graph.
import { graph } from '@forge/teamwork-graph';
import { kvs } from '@forge/kvs';
import { asApp, route } from '@forge/api';
import { demoGraphObjects, chunk } from '../../dist/connector/index.js';
import { DEMO_LABEL } from '../../dist/demo/fixture.js';

const CONNECTION = 'connector:connection-id';

/** Seed id -> Jira key, from the labels the seed script put on the demo items. */
async function demoKeys() {
  const res = await asApp().requestJira(route`/rest/api/3/search/jql?jql=${`labels = "${DEMO_LABEL}"`}&fields=labels&maxResults=100`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`Could not list demo items: ${res.status}`);
  const body = await res.json();
  const out = {};
  for (const issue of body.issues ?? []) {
    const seed = (issue.fields?.labels ?? []).find((l) => l.startsWith('gl-seed-'));
    if (seed) out[seed.slice('gl-seed-'.length)] = issue.key;
  }
  return out;
}

export async function sync() {
  const connectionId = await kvs.get(CONNECTION);
  if (!connectionId) return { synced: 0, reason: 'no connection yet' };
  const keys = await demoKeys();
  const objects = demoGraphObjects(keys, new Date().toISOString());
  let accepted = 0;
  for (const batch of chunk(objects)) {
    const res = await graph.setObjects({ objects: batch, connectionId });
    if (!res.success) throw new Error(`setObjects failed: ${res.error ?? 'unknown'}`);
    const rejected = res.results?.rejected ?? [];
    if (rejected.length) console.log(`green-light: connector rejected ${rejected.length} objects: ${JSON.stringify(rejected).slice(0, 600)}`);
    accepted += res.results?.accepted?.length ?? 0;
  }
  console.log(`green-light: connector synced ${accepted} of ${objects.length} objects for ${Object.keys(keys).length} demo items`);
  return { synced: accepted, total: objects.length };
}

export async function onConnectionChange(event) {
  const { connectionId, action } = event ?? {};
  console.log('green-light: connection event ' + JSON.stringify(event ?? {}).slice(0, 400));
  if (action === 'DELETED') {
    await kvs.delete(CONNECTION);
    return;
  }
  if (connectionId) await kvs.set(CONNECTION, connectionId);
  await sync();
}
