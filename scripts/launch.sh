#!/usr/bin/env bash
# Launch Excalidraw Offline (optionally opening a drawing). Safe to run from a
# terminal on a fresh install: it registers the launcher entry and, if the
# prebuilt app is not installed yet, runs the one-time setup first.
#   launch.sh [file.excalidraw]
set -euo pipefail

ROOT="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
SETUP="$ROOT/scripts/setup.sh"

target=""
if (( $# > 0 )) && [[ -n "${1:-}" ]]; then
  target="$(realpath -e "$1" 2>/dev/null || printf '%s' "$1")"
fi

# --check also (re)installs the launcher entry and file association.
if "$SETUP" --check; then
  if [[ -n "$target" ]]; then
    exec omarchy-shell excalidraw open "$target"
  fi
  exec omarchy-shell shell summon gfaurobert.excalidraw-offline ''
fi

setup_args=(--launch-action start)
if [[ -n "$target" ]]; then
  setup_args=(--launch-action open --launch-path "$target")
fi

if [[ -t 0 && -t 1 ]]; then
  exec "$SETUP" "${setup_args[@]}"
fi

# No terminal (launcher or keybinding): run the setup in a floating terminal.
quoted=""
for arg in "$SETUP" "${setup_args[@]}"; do
  quoted+="$(printf '%q ' "$arg")"
done
exec setsid uwsm-app -- xdg-terminal-exec \
  --app-id=org.omarchy.terminal --title='Excalidraw Offline Setup' \
  -e bash -c "$quoted"
