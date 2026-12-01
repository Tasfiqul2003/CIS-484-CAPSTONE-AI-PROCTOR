#!/usr/bin/env bash
# Stop the OralExam stack. Touches only our own processes and containers.
#
#   box_down.sh            stop everything of ours
#   box_down.sh --gpu      stop only the avatar, freeing the GPU
#
# Deliberately uses `podman stop`, never `compose down`: `down` removes
# containers and `down -v` would delete developer_pgdata, which holds the
# exam data, rosters and photos.
set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT=oralexam-developer
VITE_MATCH="$REPO/frontend/node_modules/vite/bin/vite.js"
GPU_ONLY=false
[ "${1:-}" = "--gpu" ] && GPU_ONLY=true

say() { printf '\n== %s\n' "$*"; }
ok()  { printf '   ok    %s\n' "$*"; }
nil() { printf '   --    %s\n' "$*"; }

# The avatar script runs the app and the render worker as one pipeline, so
# killing the app takes the worker with it.
say "Avatar"
if pkill -f 'avatar_app\.py' 2>/dev/null; then ok "stopped (frees ~11 GB)"; else nil "was not running"; fi
sleep 2
pkill -f 'render_worker\.py' 2>/dev/null && ok "render worker stopped" || true

if [ "$GPU_ONLY" = true ]; then
  say "Left running"
  ss -ltn | awk '{print $4}' | grep -E '[.:]810[0-5]$' | sort | sed 's/^/   /'
  nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader | sed 's/^/   GPU  /'
  exit 0
fi

say "Frontend"
# Matched by full path so a teammate's vite elsewhere on the box is untouched.
if pkill -f "$VITE_MATCH" 2>/dev/null; then ok "vite stopped"; else nil "was not running"; fi

say "Containers (ours only)"
for name in "${PROJECT}-backend-1" "${PROJECT}-db-1" ollama; do
  state=$(podman inspect "$name" --format '{{.State.Status}}' 2>/dev/null) || { nil "$name does not exist"; continue; }
  if [ "$state" = "running" ]; then
    podman stop "$name" >/dev/null && ok "$name stopped"
  else
    nil "$name was $state"
  fi
done

say "Still up (not ours — leave them alone)"
podman ps --format '{{.Names}}  {{.Status}}' | grep -v "^${PROJECT}-" | grep -v '^ollama ' | sed 's/^/   /' || nil "nothing"

say "Done"
nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader | sed 's/^/   GPU  /'
