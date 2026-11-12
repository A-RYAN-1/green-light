import ResolverModule from '@forge/resolver';
import { storage } from '@forge/api';
import { evaluateRelease } from '../../dist/engine/index.js';
import { RestEvidenceSource, SourceError } from '../../dist/sources/index.js';
import { forgeJiraApi } from '../../dist/sources/forge-api.js';

// @forge/resolver is CommonJS; under ESM its default import is the module object, so unwrap it.
const Resolver = ResolverModule.default ?? ResolverModule;
const resolver = new Resolver();

/** The project comes from where the page is open, never from the client payload. */
function projectOf(context) {
  const project = context?.extension?.project;
  if (!project?.key || project.id === undefined) throw new Error('Green Light runs on a Jira project page');
  return { key: String(project.key), id: String(project.id) };
}

async function siteUrl(api, context) {
  if (context?.siteUrl) return String(context.siteUrl).replace(/\/$/, '');
  const info = await api.getJson('/rest/api/3/serverInfo');
  return String(info.baseUrl).replace(/\/$/, '');
}

resolver.define('listVersions', async ({ context }) => {
  const project = projectOf(context);
  const res = await forgeJiraApi().getJson(`/rest/api/3/project/${encodeURIComponent(project.key)}/versions`);
  return {
    projectKey: project.key,
    versions: res.map((v) => ({
      id: String(v.id),
      name: v.name,
      released: Boolean(v.released),
      archived: Boolean(v.archived),
      releaseDate: v.releaseDate ?? null,
    })),
  };
});

resolver.define('getReleaseResult', async ({ payload, context }) => {
  const project = projectOf(context);
  const api = forgeJiraApi();
  try {
    const source = new RestEvidenceSource(api, await siteUrl(api, context));
    const release = await source.loadRelease({
      versionId: String(payload?.versionId ?? ''),
      projectKey: project.key,
      projectId: project.id,
    });
    const result = evaluateRelease(release);
    const checkedAt = new Date().toISOString();
    // Rovo actions cannot read Jira's development panel; they answer from this cache (see src/actions).
    try {
      await storage.set(`release-result:${project.key}:${release.id}`, {
        checkedAt,
        versionName: release.name,
        releaseDate: release.releaseDate ?? null,
        result,
      });
    } catch (e) {
      console.error(`green-light: could not cache the verdict: ${e instanceof Error ? e.message : String(e)}`);
    }
    return { ok: true, releaseUrl: release.url, releaseDate: release.releaseDate ?? null, checkedAt, result };
  } catch (e) {
    if (e instanceof SourceError) return { ok: false, error: e.message, itemKey: e.itemKey ?? null };
    throw e;
  }
});

export const handler = resolver.getDefinitions();
