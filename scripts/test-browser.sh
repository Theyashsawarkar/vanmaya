#!/usr/bin/env bash
# Builds the demo posts into a throwaway folder, serves it, and walks it in a headless browser (tests/browser.mjs).
# BROWSER=chromium (default) | firefox | webkit. Needs playwright-core: npm i --prefix ~/.cache/vanmaya playwright-core
# (or set PW_DIR). The same on Linux, macOS and Windows (the CI runs all three).
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'kill $(jobs -p) 2>/dev/null || true' EXIT
PY=${PY:-python3}   # "python" on Windows
VANMAYA_LIKES_API="" $PY scripts/build.py --posts tests/fixtures/posts --out "$tmp/site" >/dev/null   # never the real likes Worker
mkdir -p "$tmp/away" && echo '<!doctype html><title>away</title>' > "$tmp/away/index.html"
node tests/serve.mjs "$tmp/site" 8765 >/dev/null 2>&1 &
node tests/serve.mjs "$tmp/away" 8766 >/dev/null 2>&1 &
# wait until both answer (not a fixed pause: a slow machine just takes longer)
node -e '
const ok = (u) => fetch(u).then((r) => r.ok, () => false);
(async () => { for (let i = 0; i < 100; i++) { if (await ok("http://127.0.0.1:8765/") && await ok("http://127.0.0.1:8766/")) return; await new Promise((r) => setTimeout(r, 100)); }
  console.error("the test servers did not start"); process.exit(1); })();'
node tests/browser.mjs
