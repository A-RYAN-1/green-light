#!/usr/bin/env bash
# Rebuild and redeploy the unlicensed demo app (green-light-demo) to production from the current checkout.
# The demo app is a copy of this app with another app id, so the installation link keeps working after the
# real app is submitted to Marketplace. Needs FORGE_EMAIL and FORGE_API_TOKEN in the environment.
set -euo pipefail
DEMO_APP_ID="ari:cloud:ecosystem::app/4fa9e68d-748a-4fcc-b7ec-95c83821bb14"
SRC="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
git -C "$SRC" archive HEAD | tar -x -C "$WORK"
cd "$WORK"
sed -i -E "s#^(  id: )ari:cloud:ecosystem::app/[0-9a-f-]+#\1$DEMO_APP_ID#" manifest.yml
grep -q "$DEMO_APP_ID" manifest.yml
npm ci --no-audit --no-fund
npm run build
forge variables set -e production DIGEST_SPACE RD
forge deploy -e production --non-interactive --approve MAJOR_VERSION_RULE
