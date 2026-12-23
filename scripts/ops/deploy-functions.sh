#!/bin/bash
# Deploys Edge Functions to the live project, four at a time, with the right JWT setting for each.
# Usage: deploy-functions.sh tutor support   (after a change in _shared/, deploy every function that imports it)
set -uo pipefail
cd "$(dirname "$0")/../.."
[ $# -gt 0 ] || { echo "give one or more function names"; exit 1; }
set -a; . "$HOME/.config/axiom/supabase.env"; set +a
export OUT=$(mktemp -d)
one() {
  local f=""
  # These check the caller themselves (own token, webhook signature, cron secret, or public preview scope).
  case " tutor brain-eval zoom-webhook meta-leads-webhook session-reminders whatsapp-webhook icp-outreach course-events course-content capstone " in *" $1 "*) f=--no-verify-jwt;; esac
  if npx supabase functions deploy "$1" --project-ref hlliwyksbgbafjnjgtmv --use-api --yes $f >"$OUT/$1" 2>&1; then echo "deployed $1"; else echo "FAILED $1"; tail -4 "$OUT/$1"; return 1; fi
}
export -f one
printf '%s\n' "$@" | xargs -P 4 -I{} bash -c 'one {}'
