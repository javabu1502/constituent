#!/bin/bash
# Start a local server the way the eval runners and browser checks need it,
# then prove it works by drafting one letter.
#
#   scripts/init.sh              start (or reuse) the server on port 3123 (no model call)
#   scripts/init.sh --smoke      also draft one test letter, which spends the owner's Anthropic API key: ask first
#   scripts/init.sh --stop       stop the server this script started
#   PORT=3130 scripts/init.sh    use another port
#
# What it sets up, so no session has to work it out again:
#   - every key in .env.local
#   - Cloudflare's always-pass Turnstile test keys (server and widget), so the token "test" is accepted
#     and the bot check solves in a headless browser
#   - a placeholder CONGRESS_API_KEY when the local one is empty (the server refuses to start routes without it)
#
# The smoke test costs about two cents on the owner's Anthropic API key in .env.local, so it
# runs only with --smoke, and only after the owner has said yes.
# Nothing is written to the database and nothing is sent to any office.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${PORT:-3123}"
BASE="http://localhost:${PORT}"
STATE_DIR="${TMPDIR:-/tmp}"
PID_FILE="${STATE_DIR%/}/mydemocracy-dev-${PORT}.pid"
LOG_FILE="${STATE_DIR%/}/mydemocracy-dev-${PORT}.log"

if [ "${1:-}" = "--stop" ]; then
  if [ -f "$PID_FILE" ] && kill "$(cat "$PID_FILE")" 2>/dev/null; then
    echo "stopped the server on port ${PORT}"
  else
    echo "no server started by this script is running on port ${PORT}"
  fi
  rm -f "$PID_FILE"
  exit 0
fi

cd "$ROOT"
if [ ! -f .env.local ]; then
  echo "FAILED: ${ROOT}/.env.local is missing. Run: vercel env pull .env.local" >&2
  exit 1
fi
set -a
# shellcheck disable=SC1091
. ./.env.local
set +a
export TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
# The matching always-pass widget key, so the bot check also solves in a headless browser on localhost.
export NEXT_PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA
export CONGRESS_API_KEY="${CONGRESS_API_KEY:-placeholder}"

status() { curl -s -o /dev/null -m 60 -w '%{http_code}' "$1" || true; }

if [ "$(status "${BASE}/api/cwc/offices")" = "200" ]; then
  echo "a server is already answering on ${BASE}; using it"
  echo "  (if it was not started by this script it may lack the Turnstile test secret, and the smoke test will say so)"
else
  if lsof -tiTCP:"${PORT}" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "FAILED: port ${PORT} is taken by something that is not answering as this app. Use PORT=<other> scripts/init.sh" >&2
    exit 1
  fi
  # A stale generated types folder from an older checkout fails the type check with errors about pages that no longer exist.
  rm -rf .next/types
  nohup npx next dev -p "${PORT}" >"$LOG_FILE" 2>&1 &
  echo $! >"$PID_FILE"
  echo "starting the server on ${BASE} (log: ${LOG_FILE})"
  tries=0
  until [ "$(status "${BASE}/api/cwc/offices")" = "200" ]; do
    tries=$((tries + 1))
    if [ "$tries" -ge 40 ] || ! kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
      echo "FAILED: the server did not come up. Last lines of the log:" >&2
      tail -20 "$LOG_FILE" >&2
      exit 1
    fi
    sleep 3
  done
  echo "server is up"
fi

if [ "${1:-}" != "--smoke" ]; then
  echo "server is ready; no test letter drafted (add --smoke to draft one on the Anthropic key)"
  exit 0
fi

SIM_BASE_URL="$BASE" npx tsx scripts/smoke-letter.ts
