#!/usr/bin/env bash
set -euo pipefail

# Ops-only helper: redact a known leaked credential from local runtime files.
# Usage: PW='the-leaked-value' backend/db/scripts/redact-runtime-secrets.sh
if [[ -z "${PW:-}" ]]; then
  echo "PW is required (the value to redact)" >&2
  exit 2
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
mapfile -t FILES < <(
  grep -rl --binary-files=text -F "$PW" \
    "$ROOT/backend/agent/data" \
    "$ROOT/backend/runner/midscene_run" \
    2>/dev/null || true
)

if [[ ${#FILES[@]} -eq 0 ]]; then
  echo "no matching runtime files"
  exit 0
fi

for file in "${FILES[@]}"; do
  PW="$PW" perl -pi -e 's/\Q$ENV{PW}\E/[redacted]/g' "$file"
  echo "redacted: ${file#$ROOT/}"
done
