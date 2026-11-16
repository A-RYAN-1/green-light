import { asApp, assumeTrustedRoute } from '@forge/api';
import { evaluateRelease } from '../dist/engine/index.js';
import { JiraEvidenceSource, DemoEvidenceReader } from '../dist/sources/index.js';
import { issueKeysIn, mergeDecision } from '../dist/bitbucket/merge-check.js';

// Bitbucket custom merge check. Jira lives on another site, so it is read over REST with an API
// token kept in encrypted Forge variables (JIRA_SITE, JIRA_EMAIL, JIRA_TOKEN).
const { JIRA_SITE, JIRA_EMAIL, JIRA_TOKEN } = process.env;

const jira = {
  async getJson(path, query) {
    const qs = query ? `?${new URLSearchParams(query)}` : '';
    const res = await fetch(`https://${JIRA_SITE}${path}${qs}`, {
      headers: { Accept: 'application/json', Authorization: `Basic ${Buffer.from(`${JIRA_EMAIL}:${JIRA_TOKEN}`).toString('base64')}` },
    });
    if (!res.ok) throw new Error(`Jira ${res.status} for ${path}`);
    return res.json();
  },
};

/** Verdict of one issue: the release it is fixed in, judged as a whole, then this issue's part. */
async function resultFor(key) {
  const issue = await jira.getJson(`/rest/api/3/issue/${key}`, { fields: 'project,fixVersions' });
  const version = issue.fields.fixVersions?.[0];
  if (!version) return undefined;
  const project = issue.fields.project;
  const source = new JiraEvidenceSource(jira, `https://${JIRA_SITE}`, new DemoEvidenceReader());
  const release = await source.loadRelease({ versionId: version.id, projectKey: project.key, projectId: String(project.id) });
  const result = evaluateRelease(release);
  const item = result.items.find((i) => i.key === key);
  return item && { ...item, synthetic: (result.evidenceOrigins ?? []).includes('synthetic-demo') };
}

export async function mergeCheck(event) {
  const { workspace, repository, pullrequest } = event;
  const res = await asApp().requestBitbucket(
    assumeTrustedRoute(`/2.0/repositories/${workspace.uuid}/${repository.uuid}/pullrequests/${pullrequest.id}`),
  );
  if (!res.ok) return { success: false, message: 'Green Light could not read this pull request, so it cannot check it.' };
  const pr = await res.json();
  const keys = issueKeysIn(pr.source?.branch?.name, pr.title);
  const results = [];
  for (const key of keys) {
    try {
      const r = await resultFor(key);
      if (r) results.push(r);
    } catch (e) {
      console.error(`green-light merge check: ${key} unreadable: ${e.message}`);
    }
  }
  const d = mergeDecision(keys, results);
  console.log(`green-light merge check: PR ${pullrequest.id} keys ${keys.join(',') || '-'} verdict ${d.verdict} allowed ${d.allowed}`);
  const links = d.links.length ? ` Evidence: ${d.links.slice(0, 3).join(' ')}` : '';
  const demo = results.some((r) => r.synthetic) ? ' Note: pull request, build and deployment evidence is synthetic demo data.' : '';
  return { success: d.allowed, message: (d.message + links + demo).slice(0, 900) };
}
