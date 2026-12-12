# Security policy

## Reporting a vulnerability

Report privately through GitHub: Security tab, "Report a vulnerability" (private advisory) on
https://github.com/A-RYAN-1/green-light. Do not open a public issue for a vulnerability.

The security contact is the repository owner, A-RYAN-1. A report is acknowledged within 5 business days.

For Atlassian Marketplace, a confirmed vulnerability is also reported to Atlassian through an ECOHELP
ticket, and a fix is released as a new app version.

## What the app does with data

- Runs on Atlassian Forge. It reads Jira work items, releases and development evidence as the signed-in
  user, so Jira permissions decide what is shown.
- The scheduled digest has no user and runs as the app identity; it only reads releases and writes its own
  comments and digest page.
- No data leaves Atlassian. There are no external calls and no stored credentials.

## Dependencies

Production dependencies are audited with `npm audit --omit=dev`. High and critical findings are fixed or
overridden; remaining moderate findings sit in build-time packages inside Forge tooling and are tracked
by Dependabot. CodeQL scans every push to `main`.
