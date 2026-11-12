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

const day = (d, h) => `2026-11-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:00:00Z`;

// One item per rule the page has to show; G is the only green one.
const ITEMS = [
  { id: "a", summary: "Offline cart sync", status: "Done", runbook: true,
    pr: { state: "MERGED", title: "Sync cart edits made offline" },
    builds: [{ state: "successful", at: day(9, 10) }],
    deployments: [{ env: "testing", state: "successful", at: day(9, 12) }, { env: "staging", state: "successful", at: day(10, 9) }] },
  { id: "b", summary: "Biometric login on Android 15", status: "Done",
    pr: { state: "OPEN", title: "Use the new biometric prompt API" },
    builds: [{ state: "successful", at: day(10, 11) }] },
  { id: "c", summary: "Push notification deep links", status: "In Progress",
    pr: { state: "MERGED", title: "Route notification taps to the right screen" },
    builds: [{ state: "successful", at: day(8, 9) }, { state: "failed", at: day(11, 15) }] },
  { id: "d", summary: "Dark mode for settings screens", status: "Done",
    pr: { state: "MERGED", title: "Theme tokens for settings" },
    builds: [{ state: "successful", at: day(9, 16) }],
    deployments: [{ env: "testing", state: "successful", at: day(10, 8) }, { env: "staging", state: "failed", at: day(11, 10) }] },
  { id: "e", summary: "Faster cold start on low-memory phones", status: "Done",
    pr: { state: "MERGED", title: "Defer image cache warm-up" },
    builds: [{ state: "in_progress", at: day(12, 9) }] },
  { id: "f", summary: "Refresh app store screenshots", status: "Done" },
  { id: "g", summary: "Accessibility labels on checkout", status: "Done",
    pr: { state: "MERGED", title: "Label every checkout control" },
    builds: [{ state: "successful", at: day(10, 14) }],
    deployments: [{ env: "staging", state: "successful", at: day(11, 9) }] },
];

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
