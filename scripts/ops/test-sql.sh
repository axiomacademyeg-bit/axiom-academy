#!/bin/bash
# Builds a throwaway local Postgres with every migration and runs the SQL tests, each in its own copy.
# Usage: test-sql.sh   or   test-sql.sh rls visible_agreement      Never run these tests on the live database.
set -uo pipefail
cd "$(dirname "$0")/../.."
export LC_ALL=C D=$(mktemp -d) PORT=55487
initdb -D "$D/db" -U postgres >/dev/null
pg_ctl -D "$D/db" -o "-p $PORT -k '' -c listen_addresses=127.0.0.1" -l "$D/log" -w start >/dev/null || { cat "$D/log"; exit 1; }
trap 'pg_ctl -D "$D/db" -m fast stop >/dev/null; rm -rf "$D"' EXIT
P="psql -h 127.0.0.1 -p $PORT -U postgres -v ON_ERROR_STOP=1 -q"; export P
$P -c 'create database base' && $P -d base -f supabase/tests/local_stub.sql >/dev/null 2>&1; $P -d base -c 'create publication supabase_realtime'
for f in supabase/migrations/*.sql; do $P -d base -f "$f" >"$D/out" 2>&1 || { echo "MIGRATION FAILED $f"; grep -m2 ERROR "$D/out"; exit 1; }; done
$P -d base -f supabase/seed.sql >"$D/out" 2>&1 || { echo "SEED FAILED"; cat "$D/out"; exit 1; }
if [ $# -gt 0 ]; then L="$*"; else L=$(ls supabase/tests/*_test.sql | xargs -n1 basename | sed 's/_test.sql//'); fi
bad=0
for t in $L; do
  $P -c "create database t_$t template base"
  if $P -d "t_$t" -f "supabase/tests/${t}_test.sql" >"$D/out" 2>&1; then echo "$t ok"; else echo "$t FAILED: $(grep -m1 ERROR "$D/out")"; bad=1; fi
done
exit $bad
