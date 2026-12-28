#!/usr/bin/env bash
# Testy pravidel Firestore a cronu ve Firebase emulátoru. Projekt demo-lifepocket = jen emulátor,
# bez přihlášení a bez připojení k ostrému projektu. Potřebuje Javu 11+ a Node 20+.
# Použití: bash test/emulator/run.sh   (firebase-tools z PATH, z $FIREBASE_BIN, jinak přes npx)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
[ -d test/emulator/node_modules ] || (cd test/emulator && npm ci --no-audit --no-fund)
[ -d functions/node_modules ] || (cd functions && npm ci --no-audit --no-fund)
FB="${FIREBASE_BIN:-$(command -v firebase || true)}"
[ -n "$FB" ] || FB="npx --yes firebase-tools@15"
# Pojistka: nikdy proti ostrému projektu (demo- prefix = emulátor odmítne cloud)
export GCLOUD_PROJECT=demo-lifepocket
# Soubory postupně (sdílí jednu databázi emulátoru)
$FB emulators:exec --project demo-lifepocket --only firestore,auth \
  "node --test --test-concurrency=1 test/emulator/rules.test.mjs test/emulator/functions.test.mjs"
