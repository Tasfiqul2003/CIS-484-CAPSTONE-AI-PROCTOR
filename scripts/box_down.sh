#!/usr/bin/env bash
# Stop the OralExam stack. Touches only our own processes and containers.
#
#   box_down.sh            stop everything of ours
#   box_down.sh --gpu      stop only what holds the GPU (avatar + Ollama),
#                          leaving the exam app and database up
#
# Deliberately uses `podman stop`, never `compose down`: `down` removes
# containers and `down -v` would delete developer_pgdata, which holds the
# exam data, rosters and photos.
set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT=oralexam-developer
GPU_ONLY=false
[ "${1:-}" = "--gpu" ] && GPU_ONLY=true

say() { printf '\n== %s\n' "$*"; }
ok()  { printf '   ok    %s\n' "$*"; }
nil() { printf '   --    %s\n' "$*"; }

stop_container() {
  local name="$1" state
  state=$(podman inspect "$name" --format '{{.State.Status}}' 2>/dev/null) \
    || { nil "$name does not exist"; return; }
  if [ "$state" != "running" ]; then nil "$name was $state"; return; fi
  # Rootless podman often prints "rootless netns: kill network process:
  # permission denied" while stopping the container perfectly well, so judge
  # by the container's state afterwards rather than by the exit code.
  podman stop "$name" >/dev/null 2>&1
  sleep 1
  state=$(podman inspect "$name" --format '{{.State.Status}}' 2>/dev/null || echo gone)
  if [ "$state" = "running" ]; then
    printf '   FAIL  %s is still running\n' "$name" >&2
  else
    ok "$name stopped"
  fi
}

# Match vite by what owns port 8100, not by path: it may have been started
# with a relative path, and a teammate's vite elsewhere must not be touched.
stop_vite() {
  local pid
  pid=$(ss -ltnp 2>/dev/null | grep -F '127.0.0.1:8100' | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2)
  if [ -z "${pid:-}" ]; then nil "nothing listening on 8100"; return; fi
  if ps -p "$pid" -o args= 2>/dev/null | grep -q 'vite'; then
    kill "$pid" 2>/dev/null && ok "vite stopped (pid $pid)" || nil "could not stop pid $pid"
  else
    nil "pid $pid holds 8100 but is not vite — left alone"
  fi
}

gpu() { nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader | sed 's/^/   GPU  /'; }

# The avatar script runs the app and the render worker as one pipeline, so
# killing the app takes the worker with it.
say "Avatar"
if pkill -f 'avatar_app\.py' 2>/dev/null; then ok "stopped (frees ~11 GB)"; else nil "was not running"; fi
sleep 2
pkill -f 'render_worker\.py' 2>/dev/null && ok "render worker stopped" || true

# Ollama keeps a model resident on the card (~3.3 GB) until its keep_alive
# expires, so freeing the GPU means stopping it too. box_up.sh restarts it,
# and must do so before the avatar or the avatar script aborts.
say "Ollama"
stop_container ollama

if [ "$GPU_ONLY" = true ]; then
  sleep 2
  say "Left running"
  ss -ltn | awk '{print $4}' | grep -E '[.:]810[0-5]$' | sort | sed 's/^/   /'
  gpu
  exit 0
fi

say "Frontend"
stop_vite

say "Exam containers"
stop_container "${PROJECT}-backend-1"
stop_container "${PROJECT}-db-1"

say "Still up (not ours — leave them alone)"
podman ps --format '{{.Names}}  {{.Status}}' | grep -vE "^(${PROJECT}-|ollama )" | sed 's/^/   /' || nil "nothing"

say "Done"
sleep 2
gpu
