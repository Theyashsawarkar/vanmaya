#!/usr/bin/env bash
# Builds the demo posts into a throwaway folder, serves it, and walks it in headless Chromium (tests/browser.mjs).
# Needs playwright-core: npm i --prefix ~/.cache/vanmaya playwright-core (or set PW_DIR).
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'kill $(jobs -p) 2>/dev/null || true' EXIT
PY=${PY:-python3}   # "python" on Windows
VANMAYA_LIKES_API="" $PY scripts/build.py --posts tests/fixtures/posts --out "$tmp/site" >/dev/null   # never the real likes Worker
mkdir -p "$tmp/away" && echo '<!doctype html><title>away</title>' > "$tmp/away/index.html"
$PY -m http.server 8765 --bind 127.0.0.1 -d "$tmp/site" >/dev/null 2>&1 &
$PY -m http.server 8766 --bind 127.0.0.1 -d "$tmp/away" >/dev/null 2>&1 &
sleep 1
node tests/browser.mjs
