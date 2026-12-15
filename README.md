# green-light

A Forge app for Jira that answers one question before a release: **is it safe to ship?**

For a Jira version it checks every work item against its pull requests, builds, deployments and the linked rollback runbook, and marks the release green, amber or red with the exact missing proof and a link to the evidence. A Rovo agent (Release Captain) answers the same question in chat, and the same three actions are exposed as MCP tools.

<sub>Last updated: 2026-12-16 &middot; Built for Atlassian Codegeist 2026 (Apps for Software Teams) &middot; the Jira page and Rovo agent are live on a Forge demo site and read real GitHub evidence only: no synthetic data, no connector</sub>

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

Demo video (2 minutes): https://youtu.be/Lfuh4o_l8Yg

The app is installed on a Forge demo site, which is not public. To try it yourself you need a free Atlassian developer site (see [Deployment](#deployment)) with the free GitHub for Atlassian app connected to a repository, or the judges' installation link given with the Codegeist submission. On the demo site, project `MOBL`, release `Mobile 2.4.0`, whose work items are linked to real pull requests, GitHub Actions runs and deployments of this repository:

1. Open the project, then the **Green Light** tab, and pick `Mobile 2.4.0`: the verdict is red, score 28, with 2 red, 3 amber and 2 green work items. Each reason links to the work item, whose Development panel lists the real evidence.
2. In Rovo chat choose **Release Captain** and ask "What is blocking Mobile 2.4.0 in MOBL?": the answer lists the same reasons.
3. The same actions are exposed as MCP tools (see [docs/mcp.md](docs/mcp.md)); a live MCP client check is not shown, see Known limitations.

Release Captain answering "Is Mobile 2.4.0 safe to ship?" on the demo site (2026-11-24, dark theme, real data): red, with each blocker and its reason.

<p align="center"><img src="docs/images/rovo-answer-red-dark.png" alt="Release Captain says Mobile 2.4.0 is not safe to ship" width="860"></p>

Screenshots taken on the demo site on 2026-12-15 and 2026-12-06 (dark theme), all from real data. The page for `Mobile 2.4.0` (release date moved to 2026-12-20 so the forecast reads "Will miss the date"):

<p align="center"><img src="docs/images/mobile-page-dark.png" alt="Green Light page, Mobile 2.4.0" width="860"></p>

The forecast and the kept history of checks:

<p align="center"><img src="docs/images/mobile-forecast-dark.png" alt="Forecast and history, Mobile 2.4.0" width="860"></p>

The work items, red first (2026-12-15). MOBL-59 and MOBL-64 are red because their latest deployments to staging failed on purpose (the GL-17 test); MOBL-60 has merged code but is not Done, MOBL-62 is still building and MOBL-63 is Done with no pull request; MOBL-58 and MOBL-61 are green:

<p align="center"><img src="docs/images/mobile-items-dark.png" alt="Work items, Mobile 2.4.0" width="860"></p>

Release Captain also writes, always after a confirmation card, and always as the signed-in user, so Jira and Confluence permissions decide what is allowed. `comment-on-blockers` adds one comment to each red work item, and `publish-release-notes` creates a Confluence page in a space you name; open problems stay in the notes:

<p align="center"><img src="docs/images/captain-publish-card-dark.png" alt="Confirmation card for publishing release notes" width="860"></p>

The comment written on a red item and the Confluence digest page are in the feature list below.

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

**Teamwork Graph evidence source** (GL-4, PR #7). Reads pull requests, builds and deployments through the curated query `jiraWorkItemDevelopmentArtifacts` as the signed-in user.

**Development summary fallback** (PR #40, 2026-11-19). On the demo site the graph lists development artifacts but returns null for every node, so the graph is tried first and, when it fails for an item, Jira's own Development summary (the Development field, readable as the viewing user) answers with the pull request state, build counts and environment status. The summary has no per-item links, so each reason links to the work item and its Development panel. An item that neither reader can read is shown amber as unreadable, never as having no evidence. The page names the sources it used.

**Real data only** (PR #35, 2026-11-19). The synthetic fixture, the demo evidence reader, the Teamwork Graph connector with its hourly sync, the seed web trigger and the public evidence page were removed. Evidence comes from GitHub through the free GitHub for Atlassian app: real pull requests (#32, #36 to #39), the repository's CI runs, and deployments recorded by the manually run `deploy` workflow (`.github/workflows/deploy.yml`, PR #34).

**Jira issue panel** (GL-12, PR #42, 2026-11-20). A panel on every work item in a release that shows whether the item blocks its release, the release name and score, each reason with its link, and a "To fix" line for the first finding. It runs the same engine as the page. Checked live on MOBL-61: Blocks the release, Mobile 2.4.0, score 28, "latest deployment to staging failed", "Fix the failed deployment and deploy again."

<p align="center"><img src="docs/images/issue-panel-dark.png" alt="Green Light panel on MOBL-61" width="860"></p>

**Verdict history** (GL-13, PR #44, 2026-11-21). Every check of a release is kept in app storage (the newest 20 per release; a check that finds the same state only refreshes the time of the last one). The release page shows a History card with the score trend, what changed since the previous check per work item (turned red or green, reasons that appeared or cleared, items that joined or left) and the recent checks. Checked live on Mobile 2.4.0 over six checks: after the staging deployment and the pull request link were recorded, the card showed "score +29, verdict red to amber", MOBL-59 amber to green and MOBL-61 red to green, and the trend read "Score is rising".

<p align="center"><img src="docs/images/history-dark.png" alt="Green Light history card on Mobile 2.4.0" width="860"></p>

**Workflow validator** (GL-14, PR #46, #47, 2026-11-21). A Jira workflow validator, "Green Light release check", added to the transition into Done. It judges the work item as if it were already Done: a failed build, a failed deployment or a linked pull request that is not merged makes it red, the move is refused, and the message names each reason with how to fix it. Amber and green items pass, and so does an item with no fix version or no evidence, because blocking on evidence nobody can supply would only stop work. It reads live evidence first and the last page check if that fails, and logs whether it allowed or blocked each move. Checked live on MOBL-60 (In Progress, pull request open): moving it to Done showed "Transition failed" with the text below and the status stayed In Progress. The first version judged the item by its old status and let this same move through; the live test found that, and PR #47 fixed it.

<p align="center"><img src="docs/images/validator-block-dark.png" alt="Jira refusing the move of MOBL-60 to Done" width="860"></p>

Setup is one step in Jira: edit the workflow, open the transition into Done, add "Green Light release check" under Validate details, and publish. The site used for this check is on a paid plan; Jira Free probably restricts custom workflow validators (not checked on a Free site).

**Daily release digest** (GL-15, 2026-11-23). A scheduled trigger runs once a day, checks every unreleased version on the site and writes one Confluence page per release, "<version> release digest", in the space named by the `DIGEST_SPACE` variable. The page shows the verdict, score, what changed since the last check (from the GL-13 history) and the reasons with their links. The next run updates the same page, never a second one: the page id is kept in app storage, and a page that already has the title is adopted instead of failing. The Checks table shows the newest 7 checks with dates like 2026-11-24 02:30 UTC. Only the Jira install writes the page, because each install keeps its own history in its own storage (2026-11-24; live check pending the next daily run). A release with more than 500 work items is skipped with a log line rather than given a partial verdict. The trigger runs as the app, so the app account needs access to the space.

<p align="center"><img src="docs/images/digest-dark.png" alt="Mobile 2.4.0 release digest page in Confluence" width="860"></p>

**What changed since yesterday** (GL-16, 2026-11-25). Release Captain's `check-release` answer now ends with one paragraph that compares the live check with the state 24 hours ago, read from the stored history (page and digest checks): the verdict and score move, and each work item that got worse or better with the rules that appeared or cleared. A history younger than 24 hours is compared from its first check and says so. History entries now keep when their state began, because re-checking an unchanged state only refreshed the last entry's time. Checked live on the demo site on 2026-11-25.

<p align="center"><img src="docs/images/since-yesterday-dark.png" alt="Release Captain answering what changed since yesterday" width="860"></p>

**Red alerts** (GL-17, 2026-11-28). When the digest finds an item that was not red at the last check and is red now, it adds one comment to that Jira work item with the rules that failed and a link to each piece of evidence, and does not repeat it while the item stays red. Checked live on the demo site: a staging deployment of MOBL-64 was failed on purpose on 2026-11-26, and the 2026-11-28 digest commented "Green Light alert 2026-11-28: MOBL-64 turned red in Mobile 2.4.0 since the check at 2026-11-28 13:47 UTC" with the failed build and the still-open pull request of the MOBL-64 branch as reasons (the Development panel shows the open pull request and the failing build).

<p align="center"><img src="docs/images/alert-comment-dark.png" alt="Green Light alert comment on MOBL-64" width="860"></p>

Two live-check findings are fixed: the Teamwork Graph can lag Jira by days, so the Development summary decides when its newest build or deployment is newer (#62); and a failed build used to sort before a successful one with the same time (#54).

Setup: `forge variables set DIGEST_SPACE <space key>`, then in the space open Space settings, Permissions, add the app account as an individual user with View, Add pages and Edit pages (the app cannot grant itself this). Checked live on the demo site, space `RD`: pages for the two unreleased MOBL versions were created and then updated by later runs; the Jira and Confluence installs of the app have separate storage but share one page, because a page that already has the title is adopted instead of created again (live check passed 2026-11-24: hourly runs from all installs updated the same two pages with no errors).

In Jira's new issue view a Forge panel stays hidden until it is switched on once per user: open the apps icon under the issue title (the circle with a dot) and choose Green Light.

**Release verdict in the Teamwork Graph** (GL-18, PR #64, #67, 2026-12-06). The hourly digest also writes each release's verdict into the Teamwork Graph as a PAGE document, so Rovo Search finds it without opening the app. The first category tried, `document`, was refused by the graph and `page` was refused too; the enum wants uppercase `PAGE` (#67). Checked live on the demo site: the 2026-12-06 05:26 UTC digest logged "graph document written" for MOBL Version 1.0 and Mobile 2.4.0, and Rovo Search for "Mobile 2.4.0 release verdict" lists "Mobile 2.4.0 release verdict: red" first, as a Green Light release evidence page updated an hour earlier.

<p align="center"><img src="docs/images/rovo-search-verdict-dark.png" alt="Rovo Search finding the Mobile 2.4.0 verdict" width="860"></p>

**Release forecast** (GL-19, PR #65, 2026-12-01). From the kept checks the page and Release Captain work out how fast open items are being cleared, the estimated clear date, which items keep flipping between states and how long each has been open, and say whether the release will make its date. Checked live on 2026-12-01 on Mobile 2.4.0: "Will miss the date", 5 items open at 1.32 cleared a day, clear by 2026-12-05, and Release Captain gave the same line.

**Go or no-go brief** (GL-20, PR #69, 2026-12-06). A new Release Captain action, `go-no-go`, gives one answer for the release meeting: GO, GO, BUT AT RISK or NO-GO, the red items to fix first with their first reason, the amber items and the forecast, then offers to comment on the blockers (the existing `comment-on-blockers` action, run only when the user says yes). Any red item or red release finding makes it NO-GO; a forecast of will-miss or overdue makes a green release GO, BUT AT RISK. Checked live on the demo site: "Is Mobile 2.4.0 a go or no-go?" answered NO-GO with score 28, MOBL-59 and MOBL-64 as the red items, three amber items and the overdue forecast.

<p align="center"><img src="docs/images/go-no-go-dark.png" alt="Release Captain giving the go or no-go brief" width="860"></p>

**Release Captain writes** (GL-11, PR #29, #30). Two more Rovo actions, `publish-release-notes` (creates a Confluence page, scopes `write:page:confluence` and `read:space:confluence`) and `comment-on-blockers` (one Jira comment per red item, scope `write:jira-work`). Reads accept a version name with its prefix dropped when exactly one version ends with it; writes require the exact name and list the versions otherwise.

**MCP tools** (GL-6, PR #8). The same three actions exposed through Forge's `rovo:mcp` module (Preview), running with the calling user's Jira permissions. See [docs/mcp.md](docs/mcp.md).

## Verified on real data (2026-11-19)

GitHub for Atlassian (the free Marketplace app) is connected to this repository. The `Mobile 2.4.0` work items carry their key in a real branch and pull request title:

| Item | Real evidence | Verdict |
|---|---|---|
| MOBL-58 | pull request #36 merged, CI green, deployments to testing and staging succeeded | green |
| MOBL-59 | pull request #32 merged, CI green, no deployment | amber, not deployed |
| MOBL-60 | pull request #37 open on purpose, item In Progress | amber, not done |
| MOBL-61 | pull request #38 merged, deployment to testing succeeded, deployment to staging failed on purpose | red |
| MOBL-62, MOBL-63 | no pull request on purpose | amber, done with no code linked |
| MOBL-64 | pull request #39 merged, CI green; since 2026-11-26 a deployment to staging failed on purpose (GL-17 test) | red |

The check from a script with an API token (`scripts/check-live.mjs`) and the page inside Jira give the same verdict: red, score 28 (2026-11-28). A Jira key written in any other pull request text links that pull request as evidence, so unrelated pull requests keep the keys out of their text.

## Why it exists

Release managers answer "can we ship?" by opening every ticket, its pull request, the last build and the deploy log. The evidence is already linked in Atlassian's tools; nothing reads it as one verdict with the missing proof named. Building it showed how much of the work is deciding what to do when evidence is unreadable: an item it cannot read is shown amber with the reason, and the app never guesses green. Built for Codegeist 2026 (Rovo, Forge and MCP tracks).

## How it works

```mermaid
flowchart LR
  J[Jira versions and work items<br/>REST as the user] --> S[Evidence source]
  G[Teamwork Graph<br/>curated query as the user] --> C[Graph, then summary]
  D[Jira Development summary<br/>field as the user] --> C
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
  F->>J: Development summary of the item when the graph failed
  F->>F: evaluateRelease
  F-->>A: verdict, score, reasons with links, evidence origin
  A-->>U: answer, naming the evidence sources used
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
- **Real evidence only, with a second reader instead of a fixture.** When the graph cannot return an item, Jira's Development summary answers; it carries states and counts but no per-item links, so reasons link to the work item. Where the summary cannot say which build ran last, failed builds are ordered last so the app never guesses green.
- **Calls run as the user** (`asUser`), so the verdict never shows a user evidence they could not open themselves. The cost is that app-level background checks are not possible with the Teamwork Graph.

<details>
<summary>Project structure</summary>

```
src/engine      rules, model, evaluateRelease
src/sources     EvidenceSource, Jira mappers, Teamwork Graph reader, Development summary reader
src/captain     Rovo and MCP action logic
src/frontend    release page
src/macro       Confluence macro
src/resolvers   page resolvers
src/actions     Forge action entry points
merge-check     second Forge app: Bitbucket merge check
scripts         check-live
docs            mcp.md (client setup)
.github         ci and deploy workflows
```

</details>

## Engineering quality

| What | Result (2026-11-12) |
|---|---|
| Unit and property tests | 99 passed in 10 files (2026-11-25), including captain, history, validator and digest tests |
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

The app itself reads none. The deploy and the live check read these from the shell of the person deploying:

| Name | What it is | When it is needed |
|---|---|---|
| `FORGE_EMAIL` | Atlassian account email for the Forge CLI and `scripts/check-live.mjs` | `forge deploy`, `forge install`, live check |
| `FORGE_API_TOKEN` | Atlassian API token for the Forge CLI and the live check | `forge deploy`, `forge install`, live check |

## Deployment

Not deployed yet to a public URL; the app runs on Atlassian Forge (hosted by Atlassian, no server of ours), on the free tier, in the development environment.

1. `npm run build` (compiles TypeScript to `dist/`; Forge's bundler cannot resolve TypeScript imports itself).
2. `forge deploy -e development --no-verify`.
3. `forge install -e development --site <site>` once per site; a changed scope needs `forge install --upgrade`.

Installed on a free developer site (Jira only, no Rovo) and on a Forge demo site (Rovo chat works; expires 2027-02-10). Scopes: `read:jira-work`, `write:jira-work`, `storage:app`, Confluence page and space scopes for release notes, and the `read:graph:*` scopes for Teamwork Graph.

To give a release real deployments, run the `deploy` workflow (Actions, Run workflow) on a branch named with the Jira key and pick an environment; GitHub for Atlassian shows the deployment on that item.

## Status and roadmap

Rung reached: deployed and working on a demo site, reading real GitHub evidence (checked 2026-11-19).

Known limitations:

- **The Teamwork Graph returns null nodes on this demo site.** It lists the development artifacts but cannot return them (checked 2026-11-19; granting the branch and repository scopes did not change it), so the Development summary fallback answers and reasons link to the work item, not to the individual pull request. On a site where the graph returns nodes the reasons link to the pull requests, builds and deployments themselves.
- **The summary does not say which build ran last**, so failed builds are ordered last (pessimistic).
- Bitbucket REST enrichment is not built. The Bitbucket merge check is a second Forge app (`merge-check/`); on the free Bitbucket plan a failed check is shown on the pull request but cannot block the Merge button (Required is Premium only), and it reads Jira over REST with an API token kept as an encrypted Forge variable.
- The Rovo and MCP surfaces are Forge Preview features.
- **MCP was not verified with a client (2026-12-16).** The admin Tools toggle is on, but Claude Code 2.1.347 authenticated and then could not list the tools, and `mcp-remote` got `400 Protocol or method header mismatch` from the preview endpoint, so no client check of the three MCP tools is shown.
- **Release Captain's list links are written by the model.** In chat answers the links on red items come from the tool, but the amber item list can point to the wrong host (`jira.atlassian.com`); the evidence links on the Jira page are correct.

Roadmap:

- [x] GL-1 Release rules engine (PR #1)
- [x] GL-0 Forge app skeleton and hello page (PR #2)
- [x] GL-2 Evidence sources (PR #3)
- [x] GL-3 Jira release page (PR #5)
- [x] GL-5 Release Captain Rovo agent (PR #6)
- [x] GL-4 Teamwork Graph source (PR #7)
- [x] GL-6 MCP tools (PR #8)
- [x] Real data only: synthetic fixture, connector and evidence page removed (PR #35); Development summary fallback (PR #40)
- [x] GL-8 Bitbucket merge check: pull request MOBL-59 shows "Did not pass" with the reasons and evidence link (checked 2026-11-16, workspace green-light-lab)
- [x] GL-11 Release Captain writes release notes to Confluence and comments on red items (PR #29, #30; checked 2026-11-18)
- [x] GL-12 Jira issue panel with the verdict and a fix for each reason (PR #42; checked 2026-11-20)
- [x] GL-13 verdict history with trend and what changed since the last check (PR #44; checked 2026-11-21)
- [x] GL-14 workflow validator that blocks Done while the item is red (PR #46, #47; checked 2026-11-21)
- [x] GL-15 daily release digest page in Confluence (PR #49; checked 2026-11-24)
- [x] GL-16 what changed since yesterday in Release Captain (PR #58; checked 2026-11-25)
- [x] GL-17 comment on items that turned red (PR #60, #61, #62; checked 2026-11-28)
- [x] GL-18 release verdict as a Teamwork Graph document (PR #64, #67; checked 2026-12-06)
- [x] GL-19 release forecast (PR #65; checked 2026-12-01)
- [x] GL-20 go or no-go brief (PR #69; checked 2026-12-06)
- [x] Fresh screenshots of the Jira page, forecast and work items on real data (2026-12-15)

## Credits

Built by Aryan Deshmukh ([A-RYAN-1](https://github.com/A-RYAN-1)).
