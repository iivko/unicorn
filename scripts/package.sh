#!/usr/bin/env bash
# Build a clean extension zip for Chrome Web Store submission
set -euo pipefail
cd "$(dirname "$0")/.."

# Rebuild minified content.js
npx --yes esbuild content.js --minify --outfile=content.min.js

VERSION=$(grep '"version"' manifest.json | sed 's/.*: "\(.*\)".*/\1/')
OUT="unicorn-walk-v${VERSION}.zip"

rm -f "$OUT"
zip -r "$OUT" \
  manifest.json \
  content.min.js \
  content.css \
  background.js \
  popup.html \
  popup.js \
  popup.css \
  editor.html \
  editor.js \
  editor.css \
  assets/ \
  -x "*.DS_Store" "Thumbs.db"

echo "Built $OUT ($(du -h "$OUT" | cut -f1))"
