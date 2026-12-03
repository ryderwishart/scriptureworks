#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"
chmod +x .githooks/pre-commit scripts/bench.sh
if [ ! -d ".git" ]; then
  git init -q
fi
git config core.hooksPath .githooks
echo "✓ Installed ScriptureWorks git pre-commit performance hook (.githooks/pre-commit)."
echo "  Tip: Run 'STRICT_PERF=1 git commit ...' to turn performance warnings into hard errors."
