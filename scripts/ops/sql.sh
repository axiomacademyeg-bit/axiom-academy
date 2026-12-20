#!/bin/bash
# Runs SQL on the LIVE Axiom database. Usage: sql.sh "select 1"   or   sql.sh -f file.sql
# It can write: for a migration, wrap the file in begin; ... commit; and test it with test-sql.sh first.
set -euo pipefail
set -a; . "$HOME/.config/axiom/supabase.env"; set +a
if [ "${1:-}" = -f ]; then Q=$(cat "$2"); else Q=${1:?give a query or -f file}; fi
printf '%s' "$Q" | python3 -c "import json,sys;print(json.dumps({'query':sys.stdin.read()}))" |
  curl -sS -m 60 -X POST -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H 'Content-Type: application/json' -d @- \
  https://api.supabase.com/v1/projects/hlliwyksbgbafjnjgtmv/database/query
echo
