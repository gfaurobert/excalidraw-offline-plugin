#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${HOME}/.config/omarchy/plugins/gfaurobert.excalidraw-offline"

make -C "$ROOT" build

if [[ "${1:-}" == "--dev" || "$ROOT" != "$DEST" ]]; then
  if [[ "$ROOT" == "$DEST" ]]; then
    echo "checkout is already the plugin directory; built in place"
  else
    mkdir -p "$(dirname "$DEST")"
    rsync -a --delete \
      --exclude '.git/' \
      --exclude 'frontend/node_modules/' \
      --exclude 'cli/node_modules/' \
      --exclude 'host/build/CMakeFiles/' \
      "$ROOT/" "$DEST/"
  fi
fi

if [[ -x "$DEST/scripts/setup.sh" ]]; then
  "$DEST/scripts/setup.sh" --install-desktop
fi

if command -v omarchy-shell >/dev/null 2>&1; then
  omarchy-shell shell rescanPlugins || true
fi

echo "plugin ready at ${DEST}"
echo "enable with: omarchy plugin enable gfaurobert.excalidraw-offline"
