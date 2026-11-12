# Green Light as an MCP server

Green Light exposes Release Captain's three actions (`check-release`, `list-blockers`,
`draft-release-notes`) as MCP tools through Forge's `rovo:mcp` module (Preview). Tool calls run
with the calling user's own Jira permissions.

## Connect a client

1. A site or org admin turns on the tools: Atlassian Administration, Apps, Sites, the site,
   Connected apps, Green Light, then switch on the Tools toggles. Exposure is off by default and
   set per installation.
2. Add the server to the client. For Claude Code:

   ```
   claude mcp add --transport http green-light https://mcp.atlassian.com/forge/18a0e274-2c1a-494e-af69-ae6dbdd17100
   ```

3. Run `/mcp` in the client, pick the site where Green Light is installed, and approve the consent screen.
4. Ask: "Is Mobile 2.4.0 in MOBL safe to ship?" The client calls `check-release` with
   `projectKey: MOBL` and `version: Mobile 2.4.0`.

The endpoint answers an unauthenticated request with `401` and an OAuth protected-resource
challenge (checked 2026-11-12).
