# Permissions: why each Forge scope is requested

| Scope | Used for | Code |
|---|---|---|
| read:jira-work | Read releases, work items, links, development summary and project list | `src/sources/jira-source.ts`, `dev-summary.ts`, `src/resolvers` |
| write:jira-work | Post the one alert comment on a work item that turned red (user-initiated setting, one comment per day) | `src/digest` |
| write:page:confluence | Create and update the release digest and release notes pages when the user asks | `src/actions`, `src/digest` |
| read:space:confluence | List spaces so the page can be created in the chosen space | `src/actions`, `src/digest` |
| read:page:confluence | Find the existing digest page to update instead of duplicating it | `src/digest` |
| storage:app | Store settings, the verdict history and the graph connection id (no personal data) | `src/resolvers`, `src/graph` |
| read:graph:issue:jira | Read work items from the Teamwork Graph | `src/sources/twg-reader.ts` |
| read:graph:pull-request:external, read:graph:build:external, read:graph:deployment:external, read:graph:commit:external | Read the pull requests, builds, deployments and commits linked to a work item, the evidence behind a verdict | `src/sources/twg-reader.ts` |
| write:object:jira | `graph.setObjects`: publish one release verdict document per unreleased release so Rovo search can find it | `src/graph/index.js` |
| read:object:jira, delete:object:jira | Listed in Atlassian's Teamwork Graph connector tutorial manifest next to write:object:jira. Our code calls only `setObjects`. Kept because removing them forces a major version upgrade and the docs do not say which scope `setObjects` needs; will be dropped if Atlassian confirms they are not required. | none |

Every request runs as the signed-in user first. The app identity is used only when there is no user (scheduled digest), never after a 403.
