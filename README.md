# green-light

A Forge app for Jira, Confluence and Bitbucket that answers one question before a release: **is it safe to ship?**

For a Jira release it follows each work item through the Teamwork Graph (pull request, commit, build, deployment, feature flag, document, owner) and marks it green, amber or red with the exact missing proof. A Rovo agent answers the same question in chat, the same actions are exposed as MCP tools, and a Bitbucket merge check holds the release branch while the release is red.

Status: in development for Atlassian Codegeist 2026.

## Development

```
npm ci
npm run typecheck
npm test
```
