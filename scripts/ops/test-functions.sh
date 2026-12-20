#!/bin/bash
# Runs the Deno tests, one process per file because they share environment variables.
# Usage: test-functions.sh   or   test-functions.sh support_chat tutor_dashboard
# Known old failures are listed in AGENTS.md; anything beyond them is new.
set -uo pipefail
cd "$(dirname "$0")/../.."
export OUT=$(mktemp -d) NO_COLOR=1
one() { local b; b=$(basename "$1" _test.ts); deno test -A --no-lock --node-modules-dir=none "$1" >"$OUT/$b.txt" 2>&1; echo "$b: $(grep -E '^(ok|FAILED|error)' "$OUT/$b.txt" | tail -1 | cut -c1-120)"; }
export -f one
if [ $# -gt 0 ]; then for t in "$@"; do echo "supabase/tests/${t}_test.ts"; done; else ls supabase/tests/*_test.ts; fi | xargs -P 6 -I{} bash -c 'one {}' | sort
echo "full output: $OUT"
