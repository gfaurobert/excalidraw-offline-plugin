#!/usr/bin/env bash
set -euo pipefail

if (( $# > 0 )) && [[ -n "${1:-}" ]]; then
  target="$(realpath -e "$1" 2>/dev/null || printf '%s' "$1")"
  exec omarchy-shell excalidraw open "${target}"
else
  exec omarchy-shell shell summon gregoire.excalidraw ''
fi
