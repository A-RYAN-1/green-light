import { kvs } from '@forge/kvs';
import { graph } from '@forge/teamwork-graph';

const CONNECTION_KEY = 'graph-connection';

/** Atlassian calls this when an admin creates or deletes the Connection (Admin, Connected apps). The id is kept to write with. */
export async function onConnectionChange(request) {
  const id = request?.connectionId;
  if (request?.action === 'DELETED') {
    await kvs.delete(CONNECTION_KEY);
    console.log('green-light: graph connection deleted');
    return;
  }
  if (id) {
    await kvs.set(CONNECTION_KEY, String(id));
    console.log('green-light: graph connection created');
  }
}

/** Writes the release verdict document when a Connection exists; never throws, the digest must go on. */
export async function writeVerdictDocument(doc) {
  try {
    const connectionId = await kvs.get(CONNECTION_KEY);
    if (!connectionId) return { written: false, reason: 'no connection' };
    const res = await graph.setObjects({ objects: [doc], connectionId: String(connectionId) });
    if (!res?.success || (res.results?.rejected?.length ?? 0) > 0) {
      console.error(`green-light: graph write rejected: ${JSON.stringify(res?.results?.rejected ?? res?.error ?? res).slice(0, 400)}`);
      return { written: false, reason: 'rejected' };
    }
    return { written: true };
  } catch (e) {
    console.error(`green-light: graph write failed: ${e instanceof Error ? e.message : String(e)}`);
    return { written: false, reason: 'error' };
  }
}
