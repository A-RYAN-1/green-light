import ResolverModule from '@forge/resolver';
import { kvs } from '@forge/kvs';
import { evaluateRelease } from '../../dist/engine/index.js';
import { TwgEvidenceSource, SourceError } from '../../dist/sources/index.js';
import { load, provenance } from '../actions/index.js';
import { blockersOf, CaptainError } from '../../dist/captain/captain.js';
import { forgeJiraApi, forgeGraphApi, cloudIdOf } from '../../dist/sources/forge-api.js';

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
    const cloudId = cloudIdOf(context);
    if (!cloudId) return { ok: false, error: 'Forge did not pass the site cloud id; reload the page and check again.', itemKey: null };
    const source = new TwgEvidenceSource(api, forgeGraphApi(), await siteUrl(api, context), cloudId, { log: console.error });
    const release = await source.loadRelease({
      versionId: String(payload?.versionId ?? ''),
      projectKey: project.key,
      projectId: project.id,
    });
    const result = evaluateRelease(release);
    const checkedAt = new Date().toISOString();
    // Rovo actions fall back to this cache when they cannot load live evidence (see src/actions).
    try {
      await kvs.set(`release-result:${project.key}:${release.id}`, {
        checkedAt,
        versionName: release.name,
        releaseDate: release.releaseDate ?? null,
        result,
      });
    } catch (e) {
      console.error(`green-light: could not cache the verdict: ${e instanceof Error ? e.message : String(e)}`);
    }
    console.log(`green-light: ${project.key} ${release.name} verdict ${result.verdict} score ${result.score} evidence ${(result.evidenceOrigins ?? []).join(',')}`);
    return { ok: true, releaseUrl: release.url, releaseDate: release.releaseDate ?? null, checkedAt, result };
  } catch (e) {
    if (e instanceof SourceError) return { ok: false, error: e.message, itemKey: e.itemKey ?? null };
    throw e;
  }
});

/** GL-9: the Confluence macro card. The project and release come from the macro config, read as the viewer. */
resolver.define('getMacroStatus', async ({ payload, context }) => {
  try {
    const { version, result, releaseDate } = await load({ projectKey: payload?.projectKey, version: payload?.version }, context);
    const all = blockersOf(result);
    return {
      ok: true,
      name: version.name,
      verdict: result.verdict,
      score: result.score,
      counts: result.counts,
      total: result.items.length,
      releaseDate,
      blockers: all.slice(0, 3),
      more: Math.max(0, all.length - 3),
      note: provenance(result).trim(),
    };
  } catch (e) {
    if (e instanceof CaptainError || e instanceof SourceError) return { ok: false, error: e.message };
    throw e;
  }
});

export const handler = resolver.getDefinitions();
