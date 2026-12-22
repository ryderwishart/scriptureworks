#!/usr/bin/env bash
set -euo pipefail
detector="$(cd "$(dirname "$0")" && pwd)/desktop-changes.sh"
repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT
cd "$repo"
git init -q
git config user.name 'CI test'
git config user.email 'test@example.invalid'
git config commit.gpgsign false

commit_changes() {
  git add -A
  git commit -qm "$1"
}

expect_change() {
  local actual
  actual=$(bash "$detector" "$1" HEAD)
  if [[ "$actual" != "$2" ]]; then
    echo "Expected $2 for $1..HEAD, got $actual" >&2
    exit 1
  fi
}

mkdir -p apps/{desktop,site,web} scripts
echo base > apps/site/index.html
commit_changes initial
expect_change 0000000000000000000000000000000000000000 true
expect_change missing-base true

echo desktop > apps/desktop/app.rs
commit_changes desktop
echo page >> apps/site/index.html
echo ui > apps/web/app.tsx
commit_changes interface
expect_change HEAD~2 true
expect_change HEAD~1 false

git mv apps/desktop/app.rs apps/web/
commit_changes move
expect_change HEAD~1 true

echo packaging > scripts/package-macos-dmg.py
commit_changes packaging
expect_change HEAD~1 true
git rm -q scripts/package-macos-dmg.py
commit_changes revert
expect_change HEAD~1 true
expect_change HEAD~2 false
