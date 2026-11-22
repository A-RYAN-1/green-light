import { kvs } from '@forge/kvs';
import { evaluateRelease } from '../../dist/engine/index.js';
import { TwgEvidenceSource } from '../../dist/sources/index.js';
import { forgeJiraApi, forgeGraphApi, forgeAppWriter, cloudIdOf } from '../../dist/sources/forge-api.js';
import { appendSnapshot, changeSince, snapshotOf } from '../../dist/history/history.js';
import { digestStorage, digestTitle } from '../../dist/digest/digest.js';

/** Creates the release's digest page on first run, then updates the same page (its id is kept in app storage). */
async function upsertPage(projectKey, version, spaceId, body) {
  const key = `digest-page:${projectKey}:${version.id}`;
  const title = digestTitle(version.name);
  const pageId = await kvs.get(key);
  if (pageId) {
    try {
      const page = await forgeAppWriter.confluence('GET', `/wiki/api/v2/pages/${pageId}`);
      const next = (page?.version?.number ?? 1) + 1;
      const put = await forgeAppWriter.confluence('PUT', `/wiki/api/v2/pages/${pageId}`, {
        id: String(pageId), status: 'current', title, body: { representation: 'storage', value: body }, version: { number: next },
      });
      return { id: put?.id ?? pageId, created: false };
    } catch (e) {
      console.error(`green-light: digest page ${pageId} not updatable, creating a new one: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const page = await forgeAppWriter.confluence('POST', '/wiki/api/v2/pages', { spaceId, status: 'current', title, body: { representation: 'storage', value: body } });
  await kvs.set(key, String(page.id));
  return { id: page.id, created: true };
}

/** GL-15: scheduled once a day. One digest page per unreleased version, in the space named by the DIGEST_SPACE variable. */
export async function dailyDigest(_event, context) {
  const spaceKey = String(process.env.DIGEST_SPACE ?? '').trim();
  if (!spaceKey) {
    console.error('green-light: digest skipped, set the DIGEST_SPACE variable to a Confluence space key');
    return;
  }
  const api = forgeJiraApi();
  const cloudId = cloudIdOf(context);
  if (!cloudId) {
    console.error('green-light: digest skipped, no cloud id in the trigger context');
    return;
  }
  const spaces = await forgeAppWriter.confluence('GET', `/wiki/api/v2/spaces?keys=${encodeURIComponent(spaceKey)}`);
  const space = spaces?.results?.[0];
  if (!space) {
    console.error(`green-light: digest skipped, the app cannot see Confluence space ${spaceKey}`);
    return;
  }
  const info = await api.getJson('/rest/api/3/serverInfo');
  const source = new TwgEvidenceSource(api, forgeGraphApi(), String(info.baseUrl).replace(/\/$/, ''), cloudId, { log: () => {} });
  const projects = (await api.getJson('/rest/api/3/project/search', { maxResults: '50' }))?.values ?? [];
  let written = 0;
  for (const project of projects) {
    const versions = (await api.getJson(`/rest/api/3/project/${encodeURIComponent(project.key)}/versions`)).filter((v) => !v.archived && !v.released);
    for (const version of versions) {
      try {
        const release = await source.loadRelease({ versionId: String(version.id), projectKey: String(project.key), projectId: String(project.id) });
        const result = evaluateRelease(release);
        const checkedAt = new Date().toISOString();
        const historyKey = `release-history:${project.key}:${release.id}`;
        const stored = await kvs.get(historyKey);
        const before = Array.isArray(stored) ? stored : [];
        const snap = snapshotOf(result, checkedAt);
        const change = changeSince(before[before.length - 1], snap);
        const history = appendSnapshot(before, snap);
        await kvs.set(historyKey, history);
        const page = await upsertPage(project.key, version, space.id, digestStorage(result, history, change, release.releaseDate ?? version.releaseDate ?? null));
        written += 1;
        console.log(`green-light: digest ${project.key} ${version.name} ${result.verdict} score ${result.score} page ${page.id} ${page.created ? 'created' : 'updated'}`);
      } catch (e) {
        console.error(`green-light: digest failed for ${project.key} ${version.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  console.log(`green-light: digest wrote ${written} page(s)`);
}
