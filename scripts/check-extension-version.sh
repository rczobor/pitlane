#!/usr/bin/env bash
# Merging a new extension version releases it, so a change without a bump would never
# reach anyone. Fails when the extension (or the shared files it bundles) differs from
# the base but extension/manifest.json keeps the base's version. Tests alone need no bump.
# Usage: scripts/check-extension-version.sh [base]; the base defaults to where this
# branch left main. Compares the working tree, so uncommitted changes count.
set -euo pipefail
base="${1:-$(git merge-base HEAD origin/main 2>/dev/null || git merge-base HEAD main)}"
changed=$(git diff --name-only "$base" -- extension shared/listing.ts shared/sources.ts ':(exclude)extension/*.test.ts')
[ -z "$changed" ] && exit 0
version() { node -e 'console.log(JSON.parse(require("fs").readFileSync(0, "utf8")).version)'; }
before=$(git show "$base:extension/manifest.json" | version)
after=$(version < extension/manifest.json)
if [ "$before" = "$after" ]; then
  echo "::error file=extension/manifest.json::The extension changed but its version is still $after. Bump version in extension/manifest.json so the merge releases it."
  echo "$changed"
  exit 1
fi
