#!/usr/bin/env bash
# Print whether the net changes across a push require new desktop installers.
set -euo pipefail
before=${1-}
after=${2:?expected the deployed commit}

# New branches have an all-zero base. Force pushes can make the old tip unreachable.
if [[ -z "$before" || "$before" =~ ^0+$ ]] || ! git cat-file -e "$before^{commit}" 2>/dev/null; then
  echo "No usable push base. Building desktop installers." >&2
  echo true
  exit 0
fi

# Include deletions and both sides of moves across the desktop path boundary.
if git diff --quiet --no-renames "$before" "$after" -- \
    crates/ apps/desktop/ Cargo.toml Cargo.lock .cargo/ rust-toolchain rust-toolchain.toml \
    .github/workflows/release-desktop.yml scripts/prepare-desktop-release.mjs \
    scripts/download-packs.mjs scripts/package-macos-dmg.py; then
  echo false
else
  status=$?
  if [[ $status != 1 ]]; then exit "$status"; fi
  echo true
fi
