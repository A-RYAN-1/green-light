# green-light

A Forge app for Jira that answers one question before a release: **is it safe to ship?**

For a Jira version it checks every work item against its pull requests, builds, deployments and the linked rollback runbook, and marks the release green, amber or red with the exact missing proof and a link to the evidence. A Rovo agent (Release Captain) answers the same question in chat, and the same three actions are exposed as MCP tools.

<sub>Last updated: 2026-11-14 &middot; Private, in development for Atlassian Codegeist 2026 &middot; the Jira page, Rovo agent and MCP tools are live on a Forge demo site; the demo release's evidence is read from Teamwork Graph, written there by the app's own connector and labelled synthetic</sub>

## Contents

- [Try it](#try-it)
- [Features](#features)
- [Why it exists](#why-it-exists)
- [How it works](#how-it-works)
- [Engineering quality](#engineering-quality)
- [Run it locally](#run-it-locally)
- [Environment variables](#environment-variables)
- [Deployment](#deployment)
- [Status and roadmap](#status-and-roadmap)
- [Credits](#credits)

## Try it

Not deployed yet to a public URL: the app is installed on a Forge demo site, which is not public. To try it you need your own free Atlassian developer site (see [Deployment](#deployment)). On the demo site, with the seeded release `Mobile 2.4.0` in project `MOBL`:

1. Open the project, then the **Green Light** tab, and pick `Mobile 2.4.0`: the verdict is red, score 28, with 3 red, 2 amber and 2 green work items, each reason linking to its evidence page in [public evidence page](https://green-light-evidence.vercel.app/).
2. Pick `Version 1.0`: nine amber items, each "not done" with its status named.
3. In Rovo chat choose **Release Captain** and ask "Is Mobile 2.4.0 in MOBL safe to ship?": the answer lists the same blockers and says the pull requests, builds and deployments marked (synthetic demo) are made-up data the connector wrote into the graph.
4. Connect an MCP client with [docs/mcp.md](docs/mcp.md) and ask the same question.

Screenshots taken on the demo site (dark theme). The seeded release `Mobile 2.4.0` (red, score 28). Its evidence is read from Teamwork Graph, where the app's connector wrote it; every name carries "(synthetic demo)" and the page says so under the score:

![Green Light page, Mobile 2.4.0](docs/images/mobile-page-dark.png)

![Work items, Mobile 2.4.0](docs/images/mobile-items-dark.png)

The Release Captain agent in Rovo chat gives the same verdict and the same reasons, each linked:

![Release Captain answer](docs/images/rovo-answer-dark.png)

Release Captain also writes, always after a confirmation card, and always as the signed-in user, so Jira and Confluence permissions decide what is allowed. `comment-on-blockers` adds one comment to each red work item with the reasons and an evidence link, and skips an item that already has it:

![Jira comment written by Release Captain](docs/images/captain-comment-dark.png)

`publish-release-notes` creates a Confluence page in a space you name. Open problems stay in the notes:

![Confirmation card for publishing release notes](docs/images/captain-publish-card-dark.png)

![Release notes page created in Confluence](docs/images/captain-notes-page-dark.png)

`Version 1.0` is a real release with no seeded data: nine amber items, evidence from Jira and Teamwork Graph.

![Green Light page, Version 1.0](docs/images/page-dark.png)

The same question asked from Claude Code through the MCP server (OAuth consent, then `check-release`); the answer matches the page and states that the pull requests, builds and deployments are synthetic:

![Claude Code answering through the Green Light MCP tools](docs/images/mcp-answer.png)

## Features

**Release rules engine** (GL-1, PR #1). Pure TypeScript, shared by every surface, so the Jira page, the Rovo agent and the MCP tools cannot disagree.

- An evidence model per release: work item, pull request, build, deployment, linked document, owner and the release policy, all plain data so the engine has no I/O.
- Eleven rules, each finding with a message and a link to the evidence it is about:

  | Rule | Verdict | Fires when |
  |---|---|---|
  | `done-pr-not-merged` | red | the item is done but its pull request is still open |
  | `done-no-code` | amber | the item is done with no pull request linked |
  | `merged-not-done` | amber | the code is merged but the item is not done |
  | `not-done` | amber | the item is not done and has no merged code (its status is shown) |
  | `build-failed` | red | the item's latest build failed |
  | `build-running` | amber | a build is still running |
  | `deployment-failed` | red | the latest deployment failed or was rolled back |
  | `not-deployed` | amber | the code is merged but has not reached the target environment |
  | `owner-away` | amber | the owner is away on the release day |
  | `no-runbook` | red | the release policy asks for a rollback runbook and none is linked |
  | `empty-release` | amber | the release has no work items |

- A release verdict that is the worst of its items, and a score (the share of items with no findings) always shown with its reasons.

**Evidence sources** (GL-2, PR #3). One `EvidenceSource` interface with Jira mappers for versions, work items, pull requests, builds and deployments, and a Forge wrapper that calls Jira as the signed-in user.

**Jira release page** (GL-3, PR #5). A project page that lists the project's versions, runs the engine for the chosen one and shows the verdict, score, red-first work item table and release-level findings, in light and dark. Every reason is a link. The check time is shown and "Check again" re-reads.

**Release Captain Rovo agent** (GL-5, PR #6). Three actions, `check-release`, `list-blockers` and `draft-release-notes`, answer in Rovo chat with every reason and its link. The logic lives in `src/captain` as pure functions.

**Teamwork Graph evidence source** (GL-4, PR #7). Reads pull requests, builds and deployments through the curated query `jiraWorkItemDevelopmentArtifacts` as the signed-in user, with a chain of readers: the graph first, then a bundled synthetic fixture that answers only for work items carrying both the `green-light-demo` label and their `gl-seed-<id>` label. Synthetic evidence is labelled on the page and in every Rovo answer.

**Teamwork Graph connector** (GL-7, PR #17, #18, #19 to #22). A `graph:connector` module writes the demo release into Teamwork Graph as the app: builds, deployments, repositories and pull requests (`atlassian:build`, `atlassian:deployment`, `atlassian:repository`, `atlassian:pull-request`), each linked to its work item by `issueIdOrKeys`. An org admin connects it once (admin console, Connected apps, Connections); `onConnectionChange` syncs on connect and an hourly `syncConnector` trigger keeps it current (logs show "connector synced 19 of 19 objects for 7 demo items"). Every object name says "(synthetic demo)". The page then reads real graph nodes, and the synthetic fallback only answers for an item the graph has nothing for. A seeded pull request that the graph also holds is dropped in favour of its labelled twin, and an item with no evidence at all no longer counts as synthetic.

**Evidence page** (GL-10, PR #26). Evidence links and connector icons point to a public, non-GitHub page (https://green-light-evidence.vercel.app/), so Rovo answers no longer show a "Connect your Github account" chip.

**Release Captain writes** (GL-11, PR #29, #30). Two more Rovo actions, `publish-release-notes` (creates a Confluence page, scopes `write:page:confluence` and `read:space:confluence`) and `comment-on-blockers` (one Jira comment per red item, scope `write:jira-work`). Reads accept a version name with its prefix dropped when exactly one version ends with it; writes require the exact name and list the versions otherwise.

**MCP tools** (GL-6, PR #8). The same three actions exposed through Forge's `rovo:mcp` module (Preview), running with the calling user's Jira permissions. See [docs/mcp.md](docs/mcp.md).

## Verified on real data (2026-11-18)

Most of the demo release is synthetic and labelled so. One item was also checked with real evidence: GitHub for Atlassian (the free Marketplace app) is connected to this repository, and pull request #32 carried `MOBL-59` in its branch and title.
- The pull request, branch, commit and the real GitHub Actions run (`ci`, build #82, green) appeared in the Jira Development panel of MOBL-59.
- While the pull request was open, the release page read it as a real reason ("MOBL-59 is Done but pull request ... is not merged"), next to the synthetic twin.
- After the merge, the real reason was gone and the Development panel showed the pull request as merged.

Not yet checked on real data: real deployments, and the Release Captain chat answer for the real pull request. The item stays red because its synthetic twin is unmerged.

## Why it exists

Release managers answer "can we ship?" by opening every ticket, its pull request, the last build and the deploy log. The evidence is already linked in Atlassian's tools; nothing reads it as one verdict with the missing proof named. Building it showed how much of the work is deciding what to do when evidence is unreadable: an item it cannot read is shown amber with the reason, and the app never guesses green. Built for Codegeist 2026 (Rovo, Forge and MCP tracks).

## How it works

```mermaid
flowchart LR
  J[Jira versions and work items<br/>REST as the user] --> S[Evidence source]
  G[Teamwork Graph<br/>curated query as the user] --> C[Chain reader]
  D[Synthetic demo fixture<br/>labelled demo items only] --> C
  C --> S
  S --> E[evaluateRelease<br/>rules, verdict, score]
  E --> P[Jira release page]
  E --> R[Rovo agent Release Captain]
  E --> M[MCP tools]
```

Every surface calls `evaluateRelease(release)` and renders the same findings.

```mermaid
sequenceDiagram
  participant U as User in Rovo chat
  participant A as Release Captain
  participant F as check-release (Forge function)
  participant J as Jira REST
  participant T as Teamwork Graph
  U->>A: Is Mobile 2.4.0 in MOBL safe to ship?
  A->>F: projectKey MOBL, version Mobile 2.4.0
  F->>J: version, work items, labels, runbook links
  loop each work item
    F->>T: development artifacts of the item
    T-->>F: pull requests, builds, deployments or an error
  end
  F->>F: demo fixture for labelled demo items when the graph gave nothing
  F->>F: evaluateRelease
  F-->>A: verdict, score, reasons with links, evidence origin
  A-->>U: answer, with a synthetic-data note when it applies
```

Tech stack:

| Part | Choice |
|---|---|
| Language | TypeScript 5.7 on Node 22 (engine, sources, captain), React on Forge UI Kit for the page |
| Platform | Atlassian Forge: `jira:projectPage`, `rovo:agent`, `rovo:mcp`, Forge functions |
| Tests | Vitest and fast-check |
| CI | GitHub Actions: typecheck and tests on every pull request |

Design decisions:

- **A pure engine, I/O at the edges.** The engine takes plain data and returns findings, so every rule has a unit test and the three surfaces share one verdict. The cost is a mapping layer per source.
- **Unreadable evidence is an amber item, not "no evidence".** When the graph lists artifacts it cannot return, that item reports it (rule `evidence-unreadable`) and counts as not green, instead of passing; the other items are still judged (PR #15, 2026-11-14). A failure reading the Jira item data itself still stops the verdict. The cost is a lower score on a flaky load, and a reload fixes it.
- **Synthetic fallback only for labelled demo items.** The demo release needs pull requests and builds that Forge cannot read, so a bundled fixture serves them, but only for items carrying both demo labels, and it is labelled everywhere. Real work items never get demo data.
- **Calls run as the user** (`asUser`), so the verdict never shows a user evidence they could not open themselves. The cost is that app-level background checks are not possible with the Teamwork Graph.

<details>
<summary>Project structure</summary>

```
src/engine      rules, model, evaluateRelease
src/sources     EvidenceSource, Jira mappers, Teamwork Graph reader, demo reader, chain reader
src/captain     Rovo and MCP action logic
src/demo        synthetic fixture (MOBL-58 to MOBL-64)
src/frontend    release page
src/resolvers   page resolvers
src/actions     Forge action entry points
scripts         check-live, seed-demo, demo-doc
docs            demo.md (evidence source), mcp.md (client setup)
site            public evidence page and connector icons (Vercel, built by scripts/site-build.mjs)
```

</details>

## Engineering quality

| What | Result (2026-11-12) |
|---|---|
| Unit and property tests | 52 passed in 5 files: rules 14, sources 11, Teamwork Graph 12, captain 9, engine properties 6 |
| Property checks | verdict is the worst item, green exactly when no findings, counts and score agree, item order does not matter, adding an item never improves the verdict |
| Typecheck | `npm run typecheck`, strict TypeScript |
| CI | typecheck and tests on every pull request, green on PRs #1 to #8 |

```
npm run typecheck
npm test
```

## Run it locally

```
npm ci
npm run typecheck
npm test
npm run build
```

The tests need no Atlassian account. Running the app needs a Forge developer site (see [Deployment](#deployment)).

## Environment variables

The app itself reads none. The deploy and the demo seed script read these from the shell of the person deploying:

| Name | What it is | When it is needed |
|---|---|---|
| `FORGE_EMAIL` | Atlassian account email for the Forge CLI | `forge deploy`, `forge install` |
| `FORGE_API_TOKEN` | Atlassian API token for the Forge CLI | `forge deploy`, `forge install` |
| `SITE` | the site the seed script writes to | `scripts/seed-demo.mjs` |
| `SEED_TOKEN` | a one-run token for the seed script | `scripts/seed-demo.mjs` |

## Deployment

Not deployed yet to a public URL; the app runs on Atlassian Forge (hosted by Atlassian, no server of ours), on the free tier, in the development environment.

1. `npm run build` (compiles TypeScript to `dist/`; Forge's bundler cannot resolve TypeScript imports itself).
2. `forge deploy -e development --no-verify`.
3. `forge install -e development --site <site>` once per site; a changed scope needs `forge install --upgrade`.

Installed on a free developer site (Jira only, no Rovo) and on a Forge demo site (Rovo chat works; expires 2027-02-10). Scopes: `read:jira-work`, `storage:app`, the `read:graph:*` scopes for Teamwork Graph, and `write:build-info`, `write:deployment-info`, `write:dev-info` for the demo seed.

## Status and roadmap

Rung reached: deployed and working on a demo site, reading evidence from Teamwork Graph through the app's connector (checked 2026-11-14).

Known limitations:

- **The demo evidence is synthetic.** Data seeded through Jira's development-information APIs came back from the graph as null nodes (2026-11-12), so the demo release is now written into the graph by the app's connector instead; it is still made-up data, labelled as such. A real customer release reads real graph evidence the same way.
- **An intermittent "not permitted" error.** On 2026-11-12 one page load, with the Rovo panel open, showed "No verdict" with `User is not permitted to query this organization` from `/graphStore/cypherQueryV2`; other loads minutes apart worked. Retry with backoff (PR #11, #12) clears it on reload, and an item that still fails now shows amber instead of failing the page (PR #15).
- Bitbucket REST enrichment is not built. The Bitbucket merge check is a second Forge app (`merge-check/`); on the free Bitbucket plan a failed check is shown on the pull request but cannot block the Merge button (Required is Premium only), and it reads Jira over REST with an API token kept as an encrypted Forge variable.
- The Rovo and MCP surfaces are Forge Preview features.

Roadmap:

- [x] GL-1 Release rules engine (PR #1)
- [x] GL-0 Forge app skeleton and hello page (PR #2)
- [x] GL-2 Evidence sources (PR #3)
- [x] GL-3 Jira release page (PR #5)
- [x] GL-5 Release Captain Rovo agent (PR #6)
- [x] GL-4 Teamwork Graph source with labelled synthetic fallback (PR #7)
- [x] GL-6 MCP tools (PR #8)
- [ ] Fix the intermittent "not permitted" page error
- [x] GL-7 Teamwork Graph connector for the demo release (PR #17, #18)
- [x] GL-8 Bitbucket merge check: pull request MOBL-59 shows "Did not pass" with the reasons and evidence link (checked 2026-11-16, workspace green-light-lab)
- [x] GL-10 Evidence links and connector icons on a public non-GitHub page (PR #26)
- [x] GL-11 Release Captain writes release notes to Confluence and comments on red items (PR #29, #30; checked 2026-11-18)
- [ ] Connector icons hosted publicly before a Marketplace listing

## Credits

Built by Aryan Deshmukh ([A-RYAN-1](https://github.com/A-RYAN-1)).
