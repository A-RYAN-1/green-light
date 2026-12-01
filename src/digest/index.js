import { kvs } from '@forge/kvs';
import { evaluateRelease } from '../../dist/engine/index.js';
import { TwgEvidenceSource } from '../../dist/sources/index.js';
import { forgeJiraApi, forgeGraphApi, forgeAppWriter, cloudIdOf, productOf } from '../../dist/sources/forge-api.js';
import { appendSnapshot, changeSince, snapshotOf } from '../../dist/history/history.js';
import { digestStorage, digestTitle } from '../../dist/digest/digest.js';
import { writeVerdictDocument } from '../graph/index.js';
import { verdictDocument } from '../../dist/graph/document.js';
import { alertCommentAdf, alertMarker, newlyRed } from '../../dist/captain/captain.js';

/** GL-17: one comment, as the app, on each item that turned red since the previous check; a day's marker keeps it to one. Never stops the digest. */
async function alertNewlyRed(result, change, versionName, checkedAt) {
  for (const b of newlyRed(result, change)) {
    try {
      const existing = await forgeAppWriter.jira('GET', `/rest/api/3/issue/${encodeURIComponent(b.key)}/comment?maxResults=100`);
      if (JSON.stringify(existing?.comments ?? []).includes(alertMarker(checkedAt))) continue;
      await forgeAppWriter.jira('POST', `/rest/api/3/issue/${encodeURIComponent(b.key)}/comment`, { body: alertCommentAdf(b, versionName, checkedAt, change.since) });
      console.log(`green-light: alert ${b.key} turned red in ${versionName}`);
    } catch (e) {
      console.error(`green-light: alert for ${b.key} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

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
  // Another install or an earlier run may already own a page with this title: adopt it instead of failing.
  const found = await forgeAppWriter.confluence('GET', `/wiki/api/v2/spaces/${encodeURIComponent(spaceId)}/pages?title=${encodeURIComponent(title)}&limit=1`);
  const existing = found?.results?.[0];
  if (existing) {
    const page = await forgeAppWriter.confluence('GET', `/wiki/api/v2/pages/${existing.id}`);
    const put = await forgeAppWriter.confluence('PUT', `/wiki/api/v2/pages/${existing.id}`, {
      id: String(existing.id), status: 'current', title, body: { representation: 'storage', value: body }, version: { number: (page?.version?.number ?? 1) + 1 },
    });
    await kvs.set(key, String(existing.id));
    return { id: put?.id ?? existing.id, created: false };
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
  // Each install keeps its own history in its own storage, so two writers would alternate two different histories on one page.
  const product = productOf(context, _event?.context);
  if (product === 'confluence') {
    console.log('green-light: digest skipped, the Jira install writes the digest (this is the Confluence install)');
    return;
  }
  console.log(`green-light: digest running in the ${product ?? 'unknown'} install`);
  const api = forgeJiraApi();
  const cloudId = cloudIdOf(context);
  if (!cloudId) {
    console.error('green-light: digest skipped, no cloud id in the trigger context');
    return;
  }
  let spaces;
  try {
    spaces = await forgeAppWriter.confluence('GET', `/wiki/api/v2/spaces?keys=${encodeURIComponent(spaceKey)}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/not installed on this instance/.test(msg)) {
      console.log('green-light: digest skipped, the app is not installed in Confluence on this site');
      return;
    }
    throw e;
  }
  const space = spaces?.results?.[0];
  if (!space) {
    console.error(`green-light: digest skipped, the app cannot see Confluence space ${spaceKey}`);
    return;
  }
  const info = await api.getJson('/rest/api/3/serverInfo');
  const source = new TwgEvidenceSource(api, forgeGraphApi(), String(info.baseUrl).replace(/\/$/, ''), cloudId, { log: console.log });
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
        await alertNewlyRed(result, change, version.name, checkedAt);
        const page = await upsertPage(project.key, version, space.id, digestStorage(result, history, change, release.releaseDate ?? version.releaseDate ?? null));
        written += 1;
        const wrote = await writeVerdictDocument(verdictDocument(project.key, release, result, checkedAt, before[0]?.checkedAt ?? checkedAt, release.url ?? `${String(info.baseUrl).replace(/\/$/, '')}/projects/${project.key}`));
        if (wrote.written) console.log(`green-light: graph document written for ${project.key} ${version.name}`);
        else console.log(`green-light: graph document not written for ${project.key} ${version.name}: ${wrote.reason}`);
        console.log(`green-light: digest ${project.key} ${version.name} ${result.verdict} score ${result.score} page ${page.id} ${page.created ? 'created' : 'updated'}`);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/more than \d+ work items/.test(msg)) console.log(`green-light: digest skipped ${project.key} ${version.name}: release too large for a full verdict`);
        else console.error(`green-light: digest failed for ${project.key} ${version.name}: ${msg}`);
      }
    }
  }
  console.log(`green-light: digest wrote ${written} page(s)`);
}
