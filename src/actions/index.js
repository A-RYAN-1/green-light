import { kvs } from '@forge/kvs';
import { evaluateRelease } from '../../dist/engine/index.js';
import { TwgEvidenceSource, SourceError } from '../../dist/sources/index.js';
import { forgeJiraApi, forgeGraphApi, forgeWriter, cloudIdOf } from '../../dist/sources/forge-api.js';
import {
  CaptainError,
  pickVersion,
  blockersOf,
  goNoGoText,
  verdictText,
  releaseNotesDraft,
  releaseNotesStorage,
  blockerCommentAdf,
  COMMENT_MARKER,
} from '../../dist/captain/captain.js';
import { baselineAgo, changeSince, describeChange, snapshotOf } from '../../dist/history/history.js';
import { forecastRelease } from '../../dist/history/forecast.js';

// Rovo calls these with the action inputs as the payload. They run as the asking user.

export async function load(payload, context, exact = false) {
  const projectKey = String(payload?.projectKey ?? '').trim().toUpperCase();
  if (!projectKey) throw new CaptainError('Which Jira project key should I check?');
  const api = forgeJiraApi();
  const project = await api.getJson(`/rest/api/3/project/${encodeURIComponent(projectKey)}`);
  const versions = await api.getJson(`/rest/api/3/project/${encodeURIComponent(projectKey)}/versions`);
  const version = pickVersion(versions, payload?.version, exact);
  const info = await api.getJson('/rest/api/3/serverInfo');
  try {
    const cloudId = cloudIdOf(payload?.context, context);
    if (!cloudId) throw new SourceError('Could not read evidence: Rovo did not pass the site cloud id');
    const source = new TwgEvidenceSource(api, forgeGraphApi(), String(info.baseUrl).replace(/\/$/, ''), cloudId, { log: console.error });
    const release = await source.loadRelease({ versionId: String(version.id), projectKey, projectId: String(project.id) });
    return { version, result: evaluateRelease(release), releaseDate: release.releaseDate ?? version.releaseDate ?? null, checkedAt: null };
  } catch (e) {
    // Live evidence failed (for example no user token for Teamwork Graph); use the page's last verdict.
    if (!(e instanceof SourceError)) throw e;
    console.error(`green-light: live evidence failed in Rovo: ${e.message}`);
    const cached = await kvs.get(`release-result:${projectKey}:${version.id}`);
    if (!cached) {
      throw new CaptainError(
        `I could not read pull request and build evidence just now (${e.message}). Open the Green Light page of project ${projectKey}, pick ${version.name} once, then ask me again.`,
      );
    }
    return { version, result: cached.result, releaseDate: cached.releaseDate, checkedAt: cached.checkedAt };
  }
}

function stale(checkedAt) {
  return checkedAt ? `From the Green Light page check at ${checkedAt} (live evidence could not be read from Rovo). ` : '';
}

/** Says where the evidence came from. */
export function provenance(result) {
  const label = { 'teamwork-graph': 'Teamwork Graph', 'dev-summary': "Jira's Development summary" };
  const names = (result.evidenceOrigins ?? []).map((o) => label[o]).filter(Boolean);
  return names.length ? `Evidence: Jira work items and ${names.join(' and ')}. ` : '';
}

function guarded(fn) {
  return async (payload, context) => {
    try {
      return await fn(payload, context);
    } catch (e) {
      if (e instanceof CaptainError || e instanceof SourceError) return { ok: false, error: e.message };
      throw e;
    }
  };
}

/** GL-16: what changed since 24 hours ago, from the stored checks (page, digest). Never blocks the answer. */
export async function sinceYesterday(projectKey, version, result) {
  try {
    const stored = await kvs.get(`release-history:${projectKey}:${version.id}`);
    const base = baselineAgo(Array.isArray(stored) ? stored : [], new Date());
    if (!base) return null;
    const change = changeSince(base.snapshot, snapshotOf(result, new Date().toISOString()));
    return change ? { text: describeChange(change, base.partial), change, partial: base.partial } : null;
  } catch (e) {
    console.error(`green-light: could not read the history for the change summary: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

/** GL-19: will the release be green by its date? Read from the stored checks plus this one; nothing is written. */
export async function forecastFor(projectKey, version, result, releaseDate) {
  try {
    const stored = await kvs.get(`release-history:${projectKey}:${version.id}`);
    const now = new Date();
    const history = [...(Array.isArray(stored) ? stored : []), snapshotOf(result, now.toISOString())];
    return forecastRelease(history, now, releaseDate ?? null);
  } catch (e) {
    console.error(`green-light: could not read the history for the forecast: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

export const checkRelease = guarded(async (payload, context) => {
  const { version, result, checkedAt, releaseDate } = await load(payload, context);
  const projectKey = String(payload?.projectKey ?? '').trim().toUpperCase();
  const since = await sinceYesterday(projectKey, version, result);
  const forecast = await forecastFor(projectKey, version, result, releaseDate);
  return {
    ok: true,
    version: version.name,
    verdict: result.verdict,
    score: result.score,
    checkedAt,
    evidence: result.evidenceOrigins ?? [],
    changedSince: since?.change ?? undefined,
    forecast: forecast ?? undefined,
    answer: stale(checkedAt) + provenance(result) + verdictText(result) + (since ? `

${since.text}` : '') + (forecast ? `

Forecast (${forecast.outlook}): ${forecast.reason}` : ''),
  };
});

/** GL-20: the go or no-go brief, one answer for the release meeting. */
export const goNoGo = guarded(async (payload, context) => {
  const { version, result, checkedAt, releaseDate } = await load(payload, context);
  const projectKey = String(payload?.projectKey ?? '').trim().toUpperCase();
  const forecast = await forecastFor(projectKey, version, result, releaseDate);
  return { ok: true, version: version.name, verdict: result.verdict, checkedAt, answer: stale(checkedAt) + provenance(result) + goNoGoText(result, forecast) };
});

export const listBlockers = guarded(async (payload, context) => {
  const { version, result, checkedAt } = await load(payload, context);
  const blockers = blockersOf(result);
  return { ok: true, note: stale(checkedAt) + provenance(result) || undefined, evidence: result.evidenceOrigins ?? [], checkedAt, version: version.name, verdict: result.verdict, count: blockers.length, blockers, releaseFindings: result.releaseFindings };
});

export const draftReleaseNotes = guarded(async (payload) => {
  const { version, result, releaseDate, checkedAt } = await load(payload);
  return { ok: true, version: version.name, checkedAt, markdown: stale(checkedAt) + '\n\n' + releaseNotesDraft(result, releaseDate) };
});

/** Creates a Confluence page with the release notes. Rovo asks the user to confirm a CREATE action first. */
export const publishReleaseNotes = guarded(async (payload, context) => {
  const spaceKey = String(payload?.spaceKey ?? '').trim();
  if (!spaceKey) throw new CaptainError('Which Confluence space key should the release notes go into?');
  const { version, result, releaseDate } = await load(payload, context, true);
  const spaces = await forgeWriter.confluence('GET', `/wiki/api/v2/spaces?keys=${encodeURIComponent(spaceKey)}`);
  const space = spaces?.results?.[0];
  if (!space) throw new CaptainError(`I cannot see a Confluence space with key ${spaceKey}.`);
  const title = `${version.name} release notes (draft)`;
  const page = await forgeWriter.confluence('POST', '/wiki/api/v2/pages', {
    spaceId: space.id,
    status: 'current',
    title,
    body: { representation: 'storage', value: releaseNotesStorage(result, releaseDate) },
  });
  const url = page?._links?.base && page?._links?.webui ? `${page._links.base}${page._links.webui}` : undefined;
  return { ok: true, version: version.name, title, pageId: page?.id, url, answer: `Created the Confluence page "${title}"${url ? ` (${url})` : ''}. Open items stay listed in it.` };
});

/** Comments once on each red work item; an item that already carries the comment is skipped. */
export const commentOnBlockers = guarded(async (payload, context) => {
  const { version, result } = await load(payload, context, true);
  const blockers = blockersOf(result, false);
  const done = [];
  const skipped = [];
  for (const b of blockers) {
    const existing = await forgeWriter.jira('GET', `/rest/api/3/issue/${encodeURIComponent(b.key)}/comment?maxResults=100`);
    if (JSON.stringify(existing?.comments ?? []).includes(COMMENT_MARKER)) {
      skipped.push(b.key);
      continue;
    }
    await forgeWriter.jira('POST', `/rest/api/3/issue/${encodeURIComponent(b.key)}/comment`, { body: blockerCommentAdf(b) });
    done.push(b.key);
  }
  const answer = blockers.length === 0
    ? `${version.name} has no red items, so I commented on nothing.`
    : `Commented on ${done.length} red item(s): ${done.join(', ') || 'none'}. Already had the comment: ${skipped.join(', ') || 'none'}.`;
  return { ok: true, version: version.name, commented: done, alreadyCommented: skipped, answer };
});
