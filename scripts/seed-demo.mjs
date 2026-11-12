// Seeds a synthetic release on a Jira demo site so Green Light has real evidence to read.
// Jira and Confluence parts run as you (API token); builds, deployments and pull requests are
// written by the app's seed web trigger, because Jira only accepts them from a provider app.
//
//   JIRA_SITE=https://<site>.atlassian.net JIRA_EMAIL=... JIRA_TOKEN=... \
//   SEED_URL=<forge webtrigger url> SEED_TOKEN=... node scripts/seed-demo.mjs
//
// Safe to rerun: items are found by label, the version and the runbook page by name.
//
// The web trigger is not in the shipped manifest (a web trigger costs the app its Runs on Atlassian
// signal). For a seeding run, add under modules, deploy to development, set SEED_TOKEN, then
// `forge webtrigger create -f seed-demo`; remove it again afterwards:
//   function:   - key: seed
//                 handler: index.seed
//   webtrigger: - key: seed-demo
//                 function: seed

import { DEMO_ITEMS } from "../dist/demo/fixture.js";

const env = (k) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is not set`);
  return v;
};
const SITE = env("JIRA_SITE").replace(/\/$/, "");
const AUTH = "Basic " + Buffer.from(`${env("JIRA_EMAIL")}:${env("JIRA_TOKEN")}`).toString("base64");
const PROJECT = process.env.SEED_PROJECT ?? "MOBL";
const SPACE = process.env.SEED_SPACE ?? "ITO";
const VERSION = "Mobile 2.4.0";
const RELEASE_DATE = "2026-12-04";

// The items, their statuses and their synthetic evidence live in src/demo/fixture.ts (run `npm run build` first).
const ITEMS = DEMO_ITEMS;

async function call(method, path, body) {
  const res = await fetch(`${SITE}${path}`, {
    method,
    headers: { Authorization: AUTH, Accept: "application/json", "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function ensureVersion() {
  const project = await call("GET", `/rest/api/3/project/${PROJECT}`);
  const versions = await call("GET", `/rest/api/3/project/${PROJECT}/versions`);
  const found = versions.find((v) => v.name === VERSION);
  if (found) return { project, version: found };
  const version = await call("POST", "/rest/api/3/version", {
    name: VERSION, projectId: Number(project.id), releaseDate: RELEASE_DATE,
    description: "Synthetic demo release for Green Light",
  });
  return { project, version };
}

async function ensureItem(item, project, version) {
  const label = `gl-seed-${item.id}`;
  const hit = await call("GET", `/rest/api/3/search/jql?${new URLSearchParams({ jql: `project = ${PROJECT} AND labels = "${label}"`, fields: "status" })}`);
  let key = hit.issues[0]?.key;
  if (!key) {
    const task = project.issueTypes.find((t) => t.name === "Task");
    const made = await call("POST", "/rest/api/3/issue", {
      fields: {
        project: { key: PROJECT }, issuetype: { id: task.id }, summary: item.summary,
        labels: ["green-light-demo", label], fixVersions: [{ id: version.id }],
      },
    });
    key = made.key;
  }
  const issue = await call("GET", `/rest/api/3/issue/${key}?fields=status`);
  if (issue.fields.status.name !== item.status) {
    const { transitions } = await call("GET", `/rest/api/3/issue/${key}/transitions`);
    const t = transitions.find((x) => x.to.name === item.status);
    if (!t) throw new Error(`${key}: no transition to ${item.status}`);
    await call("POST", `/rest/api/3/issue/${key}/transitions`, { transition: { id: t.id } });
  }
  return key;
}

async function ensureRunbook(key) {
  const title = `${VERSION} rollback runbook`;
  const spaces = await call("GET", `/wiki/api/v2/spaces?keys=${SPACE}`);
  const spaceId = spaces.results[0]?.id;
  if (!spaceId) throw new Error(`Confluence space ${SPACE} not found`);
  const pages = await call("GET", `/wiki/api/v2/pages?${new URLSearchParams({ "space-id": spaceId, title })}`);
  let page = pages.results[0];
  if (!page) {
    page = await call("POST", "/wiki/api/v2/pages", {
      spaceId, status: "current", title,
      body: { representation: "storage", value: "<p>Synthetic demo runbook: roll back by redeploying the previous build to staging, then production.</p>" },
    });
  }
  const url = `${SITE}/wiki${page._links.webui}`;
  const links = await call("GET", `/rest/api/3/issue/${key}/remotelink`);
  if (!links.some((l) => l.object?.url === url)) {
    await call("POST", `/rest/api/3/issue/${key}/remotelink`, { object: { url, title } });
  }
  return url;
}

const { project, version } = await ensureVersion();
const keys = {};
for (const item of ITEMS) {
  keys[item.id] = await ensureItem(item, project, version);
  console.log(`${keys[item.id]}  ${item.status.padEnd(12)} ${item.summary}`);
}
console.log("runbook", await ensureRunbook(keys.a));

const plan = {
  items: ITEMS.filter((i) => i.pr || i.builds || i.deployments).map((i) => ({
    key: keys[i.id], pr: i.pr, builds: i.builds, deployments: i.deployments,
  })),
};
const res = await fetch(env("SEED_URL"), {
  method: "POST",
  headers: { "Content-Type": "application/json", "x-seed-token": env("SEED_TOKEN") },
  body: JSON.stringify(plan),
});
console.log("seed trigger", res.status, await res.text());
console.log(`version ${version.id} (${VERSION})`);
