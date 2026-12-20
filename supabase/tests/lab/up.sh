#!/bin/bash
# Starts a local copy of the platform: real SQL, real Edge Functions and the real website,
# with WhatsApp, Zoom and Gemini faked. Nothing leaves this computer.
# up.sh, then:  LAB=/tmp/axiom-lab deno run -A --no-lock --node-modules-dir=none supabase/tests/lab/agreement.ts   then: down.sh
set -euo pipefail
cd "$(dirname "$0")/../../.."; R=$PWD; T=$R/supabase/tests/lab; export LAB=/tmp/axiom-lab LC_ALL=C
[ ! -f $LAB/pids ] || { echo "already running: run down.sh first"; exit 1; }
rm -rf $LAB; mkdir -m 700 $LAB
initdb -D $LAB/db -U postgres >/dev/null; pg_ctl -D $LAB/db -o "-p 55488 -k '' -c listen_addresses=127.0.0.1" -l $LAB/db.log -w start >/dev/null
P="psql -h 127.0.0.1 -p 55488 -U postgres -v ON_ERROR_STOP=1 -q"
$P -f supabase/tests/local_stub.sql >/dev/null 2>&1; $P -c "create publication supabase_realtime"
for f in supabase/migrations/*.sql; do $P -f "$f" >$LAB/o 2>&1 || { echo "FAIL $f"; head -3 $LAB/o; exit 1; }; done
$P -f supabase/seed.sql >/dev/null 2>&1 || true; $P -f "$T/seed.sql" >/dev/null
bg() { local log=$1; shift; "$@" >$LAB/$log.log 2>&1 & echo $! >>$LAB/pids; }
RUN="deno run -A --no-lock --node-modules-dir=none"
bg gw $RUN "$T/gw.ts"
i=9101; for n in support inbox tutor session-coordination admin-assistant zoom-confirm; do
  bg $n env SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=anon SUPABASE_SERVICE_ROLE_KEY=service GEMINI_API_KEY=x ANTHROPIC_API_KEY=x ZOOM_ACCOUNT_ID=x ZOOM_CLIENT_ID=x ZOOM_CLIENT_SECRET=x WHATSAPP_TOKEN=x WHATSAPP_PHONE_ID=1 ADMIN_WHATSAPP=201000000001 FN=$n OUT=$LAB/out.jsonl SRC="file://${R// /%20}/supabase/functions/$n/index.ts" DENO_SERVE_ADDRESS=tcp:127.0.0.1:$i $RUN "$T/fn.ts"; i=$((i+1)); done
bg vite env VITE_SUPABASE_URL=http://127.0.0.1:54321 VITE_SUPABASE_ANON_KEY=anon node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5199 --strictPort
bg chrome "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --user-data-dir=$LAB/chrome --remote-debugging-port=9333 --use-fake-device-for-media-stream --use-fake-ui-for-media-stream --no-first-run about:blank
for _ in $(seq 40); do curl -s -o /dev/null http://127.0.0.1:5199 && curl -s -o /dev/null http://127.0.0.1:9333/json/version && curl -s -o /dev/null http://127.0.0.1:9106 && break; sleep 0.5; done
echo "ready: http://127.0.0.1:5199   logs, screenshots and everything 'sent' (out.jsonl): $LAB"
