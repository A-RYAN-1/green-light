import { kvs } from '@forge/kvs';
import { evaluateRelease } from '../../dist/engine/index.js';
import { TwgEvidenceSource, SourceError } from '../../dist/sources/index.js';
import { forgeJiraApi, forgeGraphApi, forgeWriter, cloudIdOf } from '../../dist/sources/forge-api.js';
import {
  CaptainError,
  pickVersion,
  blockersOf,
  verdictText,
  releaseNotesDraft,
  releaseNotesStorage,
  blockerCommentAdf,
  COMMENT_MARKER,
} from '../../dist/captain/captain.js';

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

/** Says where the evidence came from, and always says so when it is synthetic demo data. */
export function provenance(result) {
  const o = result.evidenceOrigins ?? [];
  if (o.includes('synthetic-demo')) {
    return 'Note: the pull requests, builds and deployments in this release are synthetic demo data bundled with Green Light (Teamwork Graph had none for these work items); the work items, statuses and runbook are real Jira and Confluence data. ';
  }
  if (!o.includes('teamwork-graph')) return '';
  // The connector writes the demo release into the graph with "(synthetic demo)" in every name.
  const demo = result.items.some((i) => i.findings.some((f) => f.message.includes('(synthetic demo)')));
  return demo
    ? 'Note: the pull requests, builds and deployments marked (synthetic demo) are made-up demo data that this app wrote into Teamwork Graph; the work items, statuses and runbook are real Jira and Confluence data. '
    : 'Evidence: Jira work items and Teamwork Graph. ';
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

export const checkRelease = guarded(async (payload, context) => {
  const { version, result, checkedAt } = await load(payload, context);
  return { ok: true, version: version.name, verdict: result.verdict, score: result.score, checkedAt, evidence: result.evidenceOrigins ?? [], answer: stale(checkedAt) + provenance(result) + verdictText(result) };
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
