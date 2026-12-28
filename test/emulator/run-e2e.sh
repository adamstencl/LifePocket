#!/usr/bin/env bash
# Scénář 2 uživatelů v prohlížeči proti emulátoru (Playwright + Chromium). Projekt demo-lifepocket, bez ostrých dat.
# Potřebuje Playwright s prohlížečem (NODE_PATH na globální node_modules, nebo npm i playwright).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
[ -d test/emulator/node_modules ] || (cd test/emulator && npm ci --no-audit --no-fund)
[ -d functions/node_modules ] || (cd functions && npm ci --no-audit --no-fund)
FB="${FIREBASE_BIN:-$(command -v firebase || true)}"
[ -n "$FB" ] || FB="npx --yes firebase-tools@15"
export GCLOUD_PROJECT=demo-lifepocket
export NODE_PATH="${NODE_PATH:-$(npm root -g)}"
$FB emulators:exec --project demo-lifepocket --only firestore,auth "node test/emulator/e2e.cjs"
