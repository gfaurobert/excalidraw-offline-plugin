#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CLI="$ROOT/bin/excalidraw"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT

"$CLI" render "$ROOT/tests/fixtures/scene-minimal.excalidraw" --out "$OUT/scene.png"
python3 - <<PY
from pathlib import Path
data = Path("$OUT/scene.png").read_bytes()
assert data.startswith(b"\x89PNG\r\n\x1a\n"), "PNG magic missing"
assert len(data) > 32, "PNG is empty"
print("png-ok")
PY

"$CLI" render "$ROOT/tests/fixtures/scene-minimal.excalidraw" --out "$OUT/scene.svg"
grep -q "<svg" "$OUT/scene.svg"
echo svg-ok

"$CLI" mermaid "$ROOT/tests/fixtures/flow.mmd" --out "$OUT/flow.excalidraw"
python3 - <<PY
import json
from pathlib import Path
doc = json.loads(Path("$OUT/flow.excalidraw").read_text())
assert doc.get("type") == "excalidraw"
print("mermaid-ok")
PY

"$CLI" diagram "$ROOT/tests/fixtures/diagram.json" --out "$OUT/diagram.excalidraw"
python3 - <<PY
import json
from pathlib import Path
doc = json.loads(Path("$OUT/diagram.excalidraw").read_text())
assert doc.get("type") == "excalidraw"
print("diagram-ok")
PY
