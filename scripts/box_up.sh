#!/usr/bin/env bash
# Start the OralExam stack on the air-gapped lab box, in the order it needs.
# Safe to run twice: anything already running is left alone.
# See docs/air-gapped-box.md for why each step is the way it is.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AVATAR_WORK="${AVATAR_WORK:-$HOME/avatar}"
TOKEN_FILE="${TOKEN_FILE:-$HOME/.avatar-service-token}"
PROJECT=oralexam-developer
COMPOSE="$REPO/compose.developer.yaml"
VITE="$REPO/frontend/node_modules/vite/bin/vite.js"
VITE_CONFIG="$REPO/frontend/vite.https.config.ts"
TLS_DIR="$HOME/.config/cybros/tls"
HTTPS_URL="https://192.168.10.254:8100"
GPU_WARN_MIB="${GPU_WARN_MIB:-2000}"

# The avatar must bind a non-loopback address: containers reach the host via
# host.containers.internal, which does not resolve to 127.0.0.1.
AVATAR_HOST="${AVATAR_HOST:-$(ip -4 -o addr show scope global | awk '{print $4}' | cut -d/ -f1 | head -1)}"

say()  { printf '\n== %s\n' "$*"; }
ok()   { printf '   ok    %s\n' "$*"; }
warn() { printf '   WARN  %s\n' "$*" >&2; }
die()  { printf '\n!! %s\n' "$*" >&2; exit 1; }
listening() { ss -ltn 2>/dev/null | awk '{print $4}' | grep -qE "[.:]$1\$"; }

[ -f "$COMPOSE" ]   || die "no compose file at $COMPOSE"
[ -f "$REPO/.env" ] || die "no .env in $REPO — compose needs the DEVELOPER_* values"
grep -q '^DEVELOPER_DATABASE_URL=' "$REPO/.env" \
  || die ".env has no DEVELOPER_DATABASE_URL (the unprefixed POSTGRES_*/DATABASE_URL belong to the team's other stack)"
[ -n "$AVATAR_HOST" ] || die "could not work out this box's LAN address; set AVATAR_HOST"

[ -f "$VITE_CONFIG" ] || die "HTTPS Vite configuration missing"
[ -r "$TLS_DIR/cybros-server.key" ] || die "TLS private key missing"
[ -r "$TLS_DIR/cybros-server.crt" ] || die "TLS server certificate missing"
[ -r "$TLS_DIR/cybros-root-ca.crt" ] || die "Root CA certificate missing"

https_ready() {
  curl --noproxy '*' -fsS --connect-timeout 2 --max-time 5 \
    --cacert "$TLS_DIR/cybros-root-ca.crt" \
    "$HTTPS_URL/" >/dev/null 2>&1 &&
  curl --noproxy '*' -fsS --connect-timeout 2 --max-time 5 \
    --cacert "$TLS_DIR/cybros-root-ca.crt" \
    "$HTTPS_URL/api/health" 2>/dev/null |
    grep -Fq '"status":"healthy"'
}

say "Exam stack (db, migrate, backend)"
podman compose -p "$PROJECT" -f "$COMPOSE" up -d >/dev/null
for _ in $(seq 1 30); do
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8101/health" || true)
  [ "$code" = "200" ] && break
  sleep 2
done
[ "${code:-}" = "200" ] || die "backend never answered on 8101 — podman logs ${PROJECT}-backend-1"
ok "backend 8101, db 8102"

say "Frontend (HTTPS Vite)"
if listening 8100; then
  https_ready || die "port 8100 is occupied but HTTPS health check failed"
  ok "HTTPS already running on 8100"
else
  [ -f "$VITE" ] || die "vite not installed at $VITE"
  (
    cd "$REPO/frontend"
    nohup node "$VITE" --config "$VITE_CONFIG" --strictPort \
      > "$HOME/vite.log" 2>&1 < /dev/null &
  )
  for _ in $(seq 1 20); do
    https_ready && break
    sleep 1
  done
  https_ready || die "HTTPS frontend failed — see ~/vite.log"
  ok "HTTPS frontend started on 8100"
fi

# Optional web-only mode for testing without shared GPU resources.
if [ "${1:-}" = "--web-only" ]; then
  say "Web services ready"
  ok "HTTPS frontend, backend and database running"
  printf '\n   Open: %s/\n' "$HTTPS_URL"
  printf '   Ollama and avatar startup skipped.\n'
  exit 0
fi

# Ollama must be live BEFORE the avatar script, or it tries to start its own
# copy, finds no models in ~/avatar/ollama/models, and aborts.
say "Ollama"
if listening 8105; then
  ok "already on 8105"
else
  podman start ollama >/dev/null || die "could not start the 'ollama' container"
  for _ in $(seq 1 20); do listening 8105 && break; sleep 1; done
  listening 8105 || die "ollama container started but nothing is on 8105"
  ok "started on 8105"
fi
curl -sf "http://127.0.0.1:8105/api/tags" >/dev/null || die "ollama is not answering /api/tags"

say "Avatar (Chatterbox + FlashHead, ~11 GB of VRAM)"
if pgrep -u "$(id -u)" -f 'avatar_app\.py' >/dev/null; then
  ok "already running"
else
  used=$(nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits | head -1)
  if [ "${used:-0}" -gt "$GPU_WARN_MIB" ]; then
    warn "$used MiB of GPU memory is already in use by something else."
    warn "Starting the avatar anyway; if it fails to allocate, that is why."
  fi
  [ -f "$TOKEN_FILE" ] || die "no service token at $TOKEN_FILE"
  ( cd "$AVATAR_WORK" && HF_HUB_OFFLINE=1 HOST="$AVATAR_HOST" \
      AVATAR_SERVICE_TOKEN="$(cat "$TOKEN_FILE")" \
      nohup bash "$REPO/avatar/start_avatar_box.sh" > "$AVATAR_WORK/start.log" 2>&1 & )
  printf '   waiting for models'
  for _ in $(seq 1 36); do
    printf '.'
    if curl -s -H "x-avatar-token: $(cat "$TOKEN_FILE")" \
         "http://$AVATAR_HOST:8103/service/status" 2>/dev/null | grep -q '"ready":true'; then
      printf '\n'; ok "ready on 8103, render worker on 8104"; break
    fi
    sleep 5
  done
  curl -s -H "x-avatar-token: $(cat "$TOKEN_FILE")" \
    "http://$AVATAR_HOST:8103/service/status" 2>/dev/null | grep -q '"ready":true' \
    || die "avatar did not reach ready — tail -40 $AVATAR_WORK/logs/app.log"
fi

say "Up"
ss -ltn | awk '{print $4}' | grep -E '[.:]810[0-5]$' | sort | sed 's/^/   /'
nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader | sed 's/^/   GPU  /'
cat <<EOF

   Connect your laptop to AI_LAB_groupA.

   Open: $HTTPS_URL/

   The client must trust the CYBROS Root CA.
   No SSH tunnel is required.
EOF
