#!/bin/bash
# Session scenarios on a throwaway local database (every migration, the lab seed) with the real shared code.
# WhatsApp / Zoom / email are recorded, never sent. Usage (repo root): bash supabase/tests/lab/scenarios.sh
set -uo pipefail
cd "$(dirname "$0")/../../.."; T=$PWD/supabase/tests/lab; L=/tmp/axiom-scen; export LC_ALL=C
[ ! -f /tmp/axiom-lab/pids ] || { echo "the lab (up.sh) is running: run down.sh first"; exit 1; }
[ -d $L/db ] && pg_ctl -D $L/db stop -m fast >/dev/null 2>&1
rm -rf $L; mkdir -m 700 $L
initdb -D $L/db -U postgres >/dev/null && pg_ctl -D $L/db -o "-p 55488 -k '' -c listen_addresses=127.0.0.1" -l $L/db.log -w start >/dev/null || exit 1
stop() { [ -n "${GW:-}" ] && kill $GW 2>/dev/null; pg_ctl -D $L/db stop -m fast >/dev/null 2>&1; }
trap stop EXIT
P="psql -h 127.0.0.1 -p 55488 -U postgres -v ON_ERROR_STOP=1 -q"
$P -f supabase/tests/local_stub.sql >/dev/null 2>&1; $P -c "create publication supabase_realtime" >/dev/null 2>&1
for f in supabase/migrations/*.sql; do $P -f "$f" >$L/o 2>&1 || { echo "FAIL $f"; head -3 $L/o; exit 1; }; done
$P -f supabase/seed.sql >/dev/null 2>&1 || true; psql -h 127.0.0.1 -p 55488 -U postgres -q -f "$T/seed.sql" >$L/seed.log 2>&1  # its sample bookings predate the payment-choice rule; only the people and subject are needed here
deno run -A --no-lock --node-modules-dir=none "$T/gw.ts" >$L/gw.log 2>&1 & GW=$!
for _ in $(seq 40); do curl -s -o /dev/null http://127.0.0.1:54321/rest/v1/subjects && break; sleep 0.25; done
deno run -A --no-lock --node-modules-dir=none "$T/scenarios.ts"; rc=$?
grep -m5 "^REST" $L/gw.log && echo "(gateway errors above, full log: $L/gw.log)"
exit $rc
