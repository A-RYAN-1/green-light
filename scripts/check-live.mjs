// Runs the Release Captain pipeline against a real site with an API token (not through Rovo).
// Usage: set -a; . ~/.config/projects-secrets/green-light-forge.env; set +a
//        node scripts/check-live.mjs <site host> <project key> [version name]
import { evaluateRelease } from '../dist/engine/index.js';
import { RestEvidenceSource } from '../dist/sources/index.js';
import { pickVersion, verdictText, blockersOf, releaseNotesDraft } from '../dist/captain/captain.js';

const [host, projectKey, versionName] = process.argv.slice(2);
if (!host || !projectKey) throw new Error('usage: check-live.mjs <host> <project key> [version]');
const auth = 'Basic ' + Buffer.from(`${process.env.FORGE_EMAIL}:${process.env.FORGE_API_TOKEN}`).toString('base64');
const base = `https://${host}`;

const api = {
  async getJson(path, query) {
    const qs = query ? `?${new URLSearchParams(query)}` : '';
    const res = await fetch(`${base}${path}${qs}`, { headers: { Authorization: auth, Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Jira ${res.status} for ${path}`);
    return res.json();
  },
};

const project = await api.getJson(`/rest/api/3/project/${projectKey}`);
const versions = await api.getJson(`/rest/api/3/project/${projectKey}/versions`);
const version = pickVersion(versions, versionName);
const release = await new RestEvidenceSource(api, base).loadRelease({ versionId: String(version.id), projectKey, projectId: String(project.id) });
const result = evaluateRelease(release);
console.log(verdictText(result));
console.log('\nBlockers:', blockersOf(result).map((b) => b.key).join(', '));
console.log('\n' + releaseNotesDraft(result, release.releaseDate ?? version.releaseDate));
