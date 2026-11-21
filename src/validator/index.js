import { kvs } from '@forge/kvs';
import { evaluateRelease } from '../../dist/engine/index.js';
import { TwgEvidenceSource } from '../../dist/sources/index.js';
import { forgeJiraApi, forgeGraphApi, cloudIdOf } from '../../dist/sources/forge-api.js';
import { asIfDone, issueStatus, validateTransition } from '../../dist/captain/captain.js';

/** The release an item blocks: its soonest unreleased fix version, else a released one. */
export function pickFixVersion(fixVersions) {
  const versions = (fixVersions ?? []).filter((v) => !v.archived);
  const open = versions.filter((v) => !v.released).sort((a, b) => (a.releaseDate ?? '9999').localeCompare(b.releaseDate ?? '9999') || a.name.localeCompare(b.name));
  return open[0] ?? versions[0];
}

/**
 * GL-14: Jira calls this on a workflow transition (add the Green Light validator to a transition into Done).
 * It tries live evidence, then the last verdict the page kept; with neither it lets the transition through,
 * because a validator that blocks on missing evidence would stop work for a reason nobody can fix.
 */
export async function validateDone(payload, context) {
  const issueKey = payload?.issue?.key ?? payload?.issueKey;
  const projectKey = payload?.issue?.fields?.project?.key ?? (issueKey ? String(issueKey).split('-')[0] : undefined);
  if (!issueKey || !projectKey) return { result: true };
  try {
    const api = forgeJiraApi();
    const issue = await api.getJson(`/rest/api/3/issue/${encodeURIComponent(issueKey)}?fields=fixVersions,project`);
    const version = pickFixVersion(issue?.fields?.fixVersions);
    if (!version) return { result: true };
    let result;
    try {
      const cloudId = cloudIdOf(payload?.context, context);
      if (!cloudId) throw new Error('no cloud id');
      const info = await api.getJson('/rest/api/3/serverInfo');
      const source = new TwgEvidenceSource(api, forgeGraphApi(), String(info.baseUrl).replace(/\/$/, ''), cloudId, { log: console.error });
      const release = await source.loadRelease({ versionId: String(version.id), projectKey: String(issue.fields.project.key), projectId: String(issue.fields.project.id) });
      result = evaluateRelease(asIfDone(release, issueKey));
    } catch (e) {
      console.error(`green-light: validator live evidence failed (${e instanceof Error ? e.message : String(e)}); using the last page check`);
      const cached = await kvs.get(`release-result:${projectKey}:${version.id}`);
      result = cached?.result;
    }
    if (!result) return { result: true };
    const check = validateTransition(issueStatus(result, issueKey));
    console.error(`green-light: validator ${issueKey} ${check.result ? 'allowed' : 'blocked'} in ${version.name}`);
    return check;
  } catch (e) {
    console.error(`green-light: validator error, allowing the transition: ${e instanceof Error ? e.message : String(e)}`);
    return { result: true };
  }
}
