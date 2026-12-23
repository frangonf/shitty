#!/usr/bin/env bash
# Read git diff --name-only --no-renames -z. Both sides of moves matter.
set -euo pipefail

scope=docs
seen=false
while IFS= read -r -d '' path; do
  seen=true
  case "$path" in
    README.md|AGENTS.md|docs/*.md) ;;
    # Rust tests read these too.
    src/shittyui/fixtures/*) scope=check ;;
    src/*|index.html|vite.config.ts|vitest.config.ts)
      if [[ $scope != check ]]; then scope=frontend; fi ;;
    *) scope=check ;;
  esac
done
if [[ $seen == false ]]; then scope=check; fi
echo "$scope"
