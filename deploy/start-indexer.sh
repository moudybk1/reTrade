#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

# Use native Node type-stripping when supported (Node >= 22.18 official builds);
# otherwise fall back to tsx (needed on distro Node builds compiled without TS support).
if node -e 'process.exit(process.features && process.features.typescript ? 0 : 1)' 2>/dev/null; then
  exec node --env-file-if-exists=.env --disable-warning=ExperimentalWarning indexer/main.ts
else
  exec npx --yes tsx --env-file-if-exists=.env --disable-warning=ExperimentalWarning indexer/main.ts
fi
