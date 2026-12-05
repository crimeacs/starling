#!/usr/bin/env bash
# Turnkey launcher for a multi-harness Starling v2 swarm (whoever invokes it leads).
#
# Usage:
#   ./start-swarm.sh                          # Auto-detect Lead (Antigravity / Claude / Codex / CLI) + bring up peers
#   ./start-swarm.sh --lead codex             # Explicitly assign Lead to Codex (or claude / antigravity / cli)
#   ./start-swarm.sh --claude 2 --codex 2     # Scale up to 2 Claude Code + 2 Codex workers
#   ./start-swarm.sh --antigravity 1          # Also spawn 1 official Antigravity peer conversation
#   ./start-swarm.sh --ghostty                # Open new Claude Code / Codex workers in visible Ghostty windows
#   ./start-swarm.sh --status                 # Show current live Lead, roster, tasks, threads, and SSE bridge status
#   ./start-swarm.sh --reset                  # Stop bridge + workers and reset room for a fresh goal
#   ./start-swarm.sh --restart-bridge         # Hot-restart the Live SSE Observer server on 127.0.0.1:4399
#
# ToS Guarantee:
#   Antigravity NEVER runs via `hcom agy`. Your active Antigravity chat leads the swarm natively,
#   and any additional Antigravity peers are created strictly via official ConversationService.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
NODE_BIN="$(command -v node || echo /opt/homebrew/bin/node)"

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'
  exit 0
fi

STATUS_ONLY=0
DO_RESET=0
UP_ARGS=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --status)
      STATUS_ONLY=1
      shift
      ;;
    --reset)
      DO_RESET=1
      shift
      ;;
    --claude|--codex|--antigravity|--lead)
      UP_ARGS+=("$1" "${2:?value required}")
      shift 2
      ;;
    --ghostty|--restart-bridge)
      UP_ARGS+=("$1")
      shift
      ;;
    *)
      echo "Unknown flag: $1 (run ./start-swarm.sh --help)" >&2
      exit 2
      ;;
  esac
done

if [[ "$DO_RESET" -eq 1 ]]; then
  "$NODE_BIN" "$ROOT/starling" reset
fi

if [[ "$STATUS_ONLY" -eq 1 ]]; then
  exec "$NODE_BIN" "$ROOT/starling" status
fi

exec "$NODE_BIN" "$ROOT/starling" up "${UP_ARGS[@]}"
