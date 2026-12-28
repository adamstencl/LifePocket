#!/usr/bin/env bash
# Scénáře v prohlížeči proti emulátoru (Playwright + Chromium). Projekt demo-lifepocket, bez ostrých dat.
# Použití: bash test/emulator/run-e2e.sh          → e2e.cjs (Adam + Jana)
#          bash test/emulator/run-e2e.sh family   → e2e-family.cjs (Adam, Jana, Petr, Lenka; snímky do $E2E_SHOTS)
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
case "${1:-}" in
  family) SCRIPT=test/emulator/e2e-family.cjs ;;
  ""|basic) SCRIPT=test/emulator/e2e.cjs ;;
  *) echo "Neznámý scénář: $1 (family | basic)" >&2; exit 2 ;;
esac
$FB emulators:exec --project demo-lifepocket --only firestore,auth "node $SCRIPT"
