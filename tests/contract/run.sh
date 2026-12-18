#!/usr/bin/env bash
# Frozen contract suite for email-code sign-in. Clean seed every run: new scratch DB, new secret, new dev server on :3300.
# Usage: bash tests/contract/run.sh [vitest args...]   (exit 124 = timeout = FAIL)
set -u
cd "$(dirname "$0")/../.."
S="${CONTRACT_SCRATCH:-${TMPDIR:-/tmp}/ambagan-contract}"
rm -rf "$S"; mkdir -p "$S"
export CONTRACT_PORT=3300 CONTRACT_BASE=http://localhost:3300 CONTRACT_DB="$S/ambagan.db" CONTRACT_LOG="$S/server.log"
export CONTRACT_SECRET="$(openssl rand -base64 32)"
export APP_URL=$CONTRACT_BASE AUTH_SECRET=$CONTRACT_SECRET ADMIN_EMAIL=admin@e2e.test DATABASE_PATH=$CONTRACT_DB ASSETS_DIR="$S/assets" NODE_ENV=development
unset SMTP_HOST SMTP_FROM_EMAIL
if lsof -i :3300 >/dev/null 2>&1; then echo "port 3300 busy"; exit 2; fi
# Next allows one dev server per project folder (another agent may hold this one), so serve a copy of the source.
APP="$(dirname "$S")/contract-app"
mkdir -p "$APP"
rsync -a --delete --exclude .git --exclude .next --exclude node_modules --exclude test-results --exclude e2e/.tmp --exclude .handoffs ./ "$APP/"
[ -d "$APP/node_modules" ] || cp -Rc node_modules "$APP/node_modules"
start() { ( cd "$APP" && exec pnpm exec next dev -p 3300 ) >>"$CONTRACT_LOG" 2>&1 & SRV=$!; }
# Next prints a one-off "upgrade reminder" and exits on the first start per folder (a retry within 5 minutes continues): start up to three times.
trap 'pkill -P ${SRV:-0} 2>/dev/null; kill ${SRV:-0} 2>/dev/null; sleep 1; lsof -ti :3300 | xargs kill 2>/dev/null; true' EXIT
for attempt in 1 2 3; do
  start
  for i in $(seq 1 90); do curl -sf -o /dev/null $CONTRACT_BASE/api/health && break; kill -0 $SRV 2>/dev/null || break; sleep 1; done
  sleep 5 # the reminder exits the server a moment after the first requests
  kill -0 $SRV 2>/dev/null && curl -sf -o /dev/null $CONTRACT_BASE/api/health && break
done
curl -sf -o /dev/null $CONTRACT_BASE/api/health || { echo "server did not start"; tail -20 "$CONTRACT_LOG"; exit 3; }
# warm the dev compiler so no scenario waits on a first compile
for p in /login /dashboard /statements/x /admin/dashboard /admin/payments /invite/x / /payments /api/auth/csrf; do curl -s -o /dev/null --max-time 90 -H "cookie: authjs.session-token=warm" "$CONTRACT_BASE$p"; done
timeout 280 pnpm vitest run tests/contract "$@"
