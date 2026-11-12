import { asUser, assumeTrustedRoute } from '@forge/api';
import { kvs } from '@forge/kvs';
import { evaluateRelease } from '../../dist/engine/index.js';
import { RestEvidenceSource, SourceError } from '../../dist/sources/index.js';
import { forgeJiraApi } from '../../dist/sources/forge-api.js';
import {
  CaptainError,
  pickVersion,
  blockersOf,
  verdictText,
  releaseNotesDraft,
  blockerComment,
} from '../../dist/captain/captain.js';

// Rovo calls these with the action inputs as the payload. They run as the asking user.

async function load(payload) {
  const projectKey = String(payload?.projectKey ?? '').trim().toUpperCase();
  if (!projectKey) throw new CaptainError('Which Jira project key should I check?');
  const api = forgeJiraApi();
  const project = await api.getJson(`/rest/api/3/project/${encodeURIComponent(projectKey)}`);
  const versions = await api.getJson(`/rest/api/3/project/${encodeURIComponent(projectKey)}/versions`);
  const version = pickVersion(versions, payload?.version);
  const info = await api.getJson('/rest/api/3/serverInfo');
  const source = new RestEvidenceSource(api, String(info.baseUrl).replace(/\/$/, ''));
  try {
    const release = await source.loadRelease({ versionId: String(version.id), projectKey, projectId: String(project.id) });
    return { version, result: evaluateRelease(release), releaseDate: release.releaseDate ?? version.releaseDate ?? null, checkedAt: null };
  } catch (e) {
    // The platform does not let Rovo actions read Jira's development panel; use the page's last verdict.
    if (!(e instanceof SourceError) || !/Could not read evidence/.test(e.message)) throw e;
    const cached = await kvs.get(`release-result:${projectKey}:${version.id}`);
    if (!cached) {
      throw new CaptainError(
        `I cannot read pull request and build evidence from inside Rovo yet. Open the Green Light page of project ${projectKey}, pick ${version.name} once, then ask me again.`,
      );
    }
    return { version, result: cached.result, releaseDate: cached.releaseDate, checkedAt: cached.checkedAt };
  }
}

function stale(checkedAt) {
  return checkedAt ? `From the Green Light page check at ${checkedAt} (Rovo cannot read live pull request and build evidence). ` : '';
}

function guarded(fn) {
  return async (payload) => {
    try {
      return await fn(payload);
    } catch (e) {
      if (e instanceof CaptainError || e instanceof SourceError) return { ok: false, error: e.message };
      throw e;
    }
  };
}

export const checkRelease = guarded(async (payload) => {
  const { version, result, checkedAt } = await load(payload);
  return { ok: true, version: version.name, verdict: result.verdict, score: result.score, checkedAt, answer: stale(checkedAt) + verdictText(result) };
});

export const listBlockers = guarded(async (payload) => {
  const { version, result, checkedAt } = await load(payload);
  const blockers = blockersOf(result);
  return { ok: true, note: stale(checkedAt) || undefined, checkedAt, version: version.name, verdict: result.verdict, count: blockers.length, blockers, releaseFindings: result.releaseFindings };
});

export const draftReleaseNotes = guarded(async (payload) => {
  const { version, result, releaseDate, checkedAt } = await load(payload);
  return { ok: true, version: version.name, checkedAt, markdown: stale(checkedAt) + '\n\n' + releaseNotesDraft(result, releaseDate) };
});

export const commentOnBlocker = guarded(async (payload) => {
  const itemKey = String(payload?.itemKey ?? '').trim().toUpperCase();
  if (!itemKey) throw new CaptainError('Which work item should I comment on?');
  const projectKey = itemKey.split('-')[0];
  const { result } = await load({ projectKey, version: payload?.version });
  const blocker = blockersOf(result).find((b) => b.key === itemKey);
  if (!blocker) return { ok: false, error: `${itemKey} is not blocking ${result.name}; no comment posted.` };
  const text = blockerComment(blocker);
  const res = await asUser().requestJira(assumeTrustedRoute(`/rest/api/3/issue/${encodeURIComponent(itemKey)}/comment`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
    }),
  });
  if (!res.ok) return { ok: false, error: `Jira refused the comment (${res.status}).` };
  return { ok: true, itemKey, posted: text };
});
