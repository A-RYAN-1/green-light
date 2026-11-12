# green-light

A Forge app for Jira, Confluence and Bitbucket that answers one question before a release: **is it safe to ship?**

For a Jira release it follows each work item through the Teamwork Graph (pull request, commit, build, deployment, feature flag, document, owner) and marks it green, amber or red with the exact missing proof. A Rovo agent answers the same question in chat, the same actions are exposed as MCP tools, and a Bitbucket merge check holds the release branch while the release is red.

<sub>Last updated: 2026-11-12 &middot; Private, in development for Atlassian Codegeist 2026 &middot; the rules engine is merged, the Forge surfaces are next</sub>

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

Nothing is hosted yet: the app needs a free Atlassian developer site to install into. Today the rules
engine runs from its tests (see [Run it locally](#run-it-locally)).

## Features

**Release rules engine** (GL-1, merged 2026-11-10, PR #1). Pure TypeScript, shared by every surface
that comes next (Jira page, Rovo actions, MCP tools, merge check).

- An evidence model per release: work item, pull request, build, deployment, linked document, owner and
  the release policy, all plain data so the engine has no I/O.
- Ten rules, each finding with a message and a link to the evidence it is about:

  | Rule | Verdict | Fires when |
  |---|---|---|
  | `done-pr-not-merged` | red | the item is done but its pull request is still open |
  | `done-no-code` | amber | the item is done with no pull request linked |
  | `merged-not-done` | amber | the code is merged but the item is not done |
  | `build-failed` | red | the item's latest build failed |
  | `build-running` | amber | a build is still running |
  | `deployment-failed` | red | the latest deployment failed or was rolled back |
  | `not-deployed` | amber | the code is merged but has not reached the target environment |
  | `owner-away` | amber | the owner is away on the release day |
  | `no-runbook` | red | the release policy asks for a rollback runbook and none is linked |
  | `empty-release` | amber | the release has no work items |

- A release verdict that is the worst of its items, and a score (the share of green items) always shown
  with its reasons.

## Why it exists

Release managers answer "can we ship?" by opening every ticket, its pull request, the last build and
the deploy log. The evidence is already linked in Atlassian's Teamwork Graph; nothing reads it as one
verdict with the missing proof named. Built for Codegeist 2026 (Rovo, Forge and MCP tracks).

## How it works

```
sources (Teamwork Graph, REST)  ->  evidence model  ->  rules  ->  findings  ->  verdict and score
                                    src/engine/model.ts   rules.ts               evaluate.ts
```

Every surface calls `evaluateRelease(release)` and renders the same findings, so the Jira page, the
Rovo agent, the MCP tools and the merge check can never disagree.

Stack: TypeScript 5.7 on Node 22, Vitest, fast-check. Forge (Jira, Confluence, Bitbucket modules and a
Rovo agent) comes with the next steps.

## Engineering quality

- 13 unit tests, one per rule and edge case, and 6 property tests: the verdict is the worst of the
  items, green exactly when there are no findings, counts and score agree, every finding points at a
  known item, the item order does not matter, adding an item never improves the verdict.
  19 passed at the merge of PR #1 (2026-11-10).
- `npm run typecheck` (strict TypeScript) and the tests run in CI on every pull request.

## Run it locally

```
npm ci
npm run typecheck
npm test
```

## Environment variables

None yet. The Forge app will read its settings from Forge environment variables; they are listed here
when they exist.

## Deployment

Not deployed. The plan is `forge deploy` to the free Atlassian developer site, then `forge install`
into Jira, Confluence and Bitbucket on that site.

## Status and roadmap

- [x] GL-1 Release rules engine with unit and property tests (2026-11-10, PR #1)
- [ ] GL-0 Free developer site and API token (the owner's step), `forge register`
- [ ] GL-2 Evidence sources: Jira and Bitbucket REST into the evidence model
- [ ] Jira release page, Rovo agent, MCP tools and the Bitbucket merge check

## Credits

Built by Aryan Deshmukh ([A-RYAN-1](https://github.com/A-RYAN-1)).
