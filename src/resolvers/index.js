import Resolver from '@forge/resolver';
import { evaluateRelease } from '../../dist/engine/index.js';
import { RestEvidenceSource, SourceError } from '../../dist/sources/index.js';
import { forgeJiraApi } from '../../dist/sources/forge-api.js';

const resolver = new Resolver();

function siteUrl(context) {
  return context.siteUrl;
}

resolver.define('listVersions', async ({ payload, context }) => {
  const res = await forgeJiraApi().getJson(`/rest/api/3/project/${payload.projectKey}/versions`);
  return res.map((v) => ({ id: v.id, name: v.name, released: Boolean(v.released), releaseDate: v.releaseDate ?? null }));
});

resolver.define('getReleaseResult', async ({ payload, context }) => {
  const source = new RestEvidenceSource(forgeJiraApi(), siteUrl(context));
  try {
    const release = await source.loadRelease({ versionId: payload.versionId, projectKey: payload.projectKey });
    return { ok: true, result: evaluateRelease(release) };
  } catch (e) {
    if (e instanceof SourceError) return { ok: false, error: e.message, itemKey: e.itemKey ?? null };
    throw e;
  }
});

export const handler = resolver.getDefinitions();
