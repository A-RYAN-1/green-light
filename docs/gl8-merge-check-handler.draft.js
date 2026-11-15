import { asApp, assumeTrustedRoute } from '@forge/api';
import { kvs } from '@forge/kvs';
import { issueKeysIn, mergeDecision } from '../../dist/bitbucket/merge-check.js';

// Bitbucket custom merge check. Runs as the app, which has no Teamwork Graph access,
// so it reads the verdicts the Green Light page last stored for each issue's fix version.

async function json(res) {
  return res.ok ? res.json() : undefined;
}

export async function mergeCheck(event) {
  const { workspace, repository, pullrequest } = event;
  const pr = await json(
    await asApp().requestBitbucket(
      assumeTrustedRoute(`/2.0/repositories/${workspace.uuid}/${repository.uuid}/pullrequests/${pullrequest.id}`),
    ),
  );
  if (!pr) return { success: false, message: 'Green Light could not read this pull request, so it cannot check it.' };
  const keys = issueKeysIn(pr.source?.branch?.name, pr.title);
  const results = [];
  for (const key of keys) {
    const issue = await json(
      await asApp().requestJira(assumeTrustedRoute(`/rest/api/3/issue/${key}?fields=project,fixVersions`), {
        headers: { Accept: 'application/json' },
      }),
    );
    for (const v of issue?.fields?.fixVersions ?? []) {
      const cached = await kvs.get(`release-result:${issue.fields.project.key}:${v.id}`);
      const hit = cached?.result?.items?.find((i) => i.key === key);
      if (hit) results.push(hit);
    }
  }
  const d = mergeDecision(keys, results);
  const links = d.links.length ? ` Evidence: ${d.links.slice(0, 3).join(' ')}` : '';
  return { success: d.allowed, message: (d.message + links).slice(0, 900) };
}
