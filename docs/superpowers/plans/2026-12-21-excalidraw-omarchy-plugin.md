# Excalidraw Offline Omarchy Plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Port `excalidraw-offline-bin` into the native Omarchy QuickShell plugin `gfaurobert.excalidraw-offline`, so a person and an AI agent can edit the same local `.excalidraw` files with live reload, Omarchy theming, and `@excalidraw/cli` renders.

**Architecture:** `omarchy-shell` loads `Service.qml` and the summon shim `Plugin.qml`. Each canvas is a separate out-of-process Qt6 WebEngine host (`omarchy-excalidraw`) because stock Quickshell `0.3.2` constructs `QGuiApplication` with `argc = 0` and `WebEngineView` then SIGABRTs the shell (`quickshell-mirror/quickshell#1393`). The host serves the React frontend and sibling `assets/` over `exoff://`, talks to the page through `QWebChannel` object `exoffBridge`, and talks to the service over a user-only Unix socket. Agents render with `bin/excalidraw` and never need a window.

**Tech Stack:** Omarchy Quickshell 0.3.2 QML, Qt 6 (`qt6-base`, `qt6-declarative`, `qt6-webengine`, `qt6-webchannel`), CMake, C++17, React 19, `@excalidraw/excalidraw`, Vite, pnpm, Node.js 22+, `@excalidraw/cli@1.4.0`.

## Global Constraints

- Linux on Omarchy only. Drop macOS, Windows, the Tauri shell, the Rust Axum localhost server, every `/api/*` HTTP route, the `excalidraw-offline` headless CLI, in-app Skills/Runtime/Assets/About menus, Excalidraw+ login, cloud scenes, comments, `excalidraw mcp`, OS file associations, real-time multiplayer, embedding `WebEngineView` inside `omarchy-shell`, and crash-recovery journals.
- Target stock Omarchy Quickshell `0.3.2` (revision `2b4501a2`). The WebEngine window runs out of process. `omarchy-shell` stays the single Quickshell process.
- Plugin id, installed folder name, and config directory name are `gfaurobert.excalidraw-offline`. Host binary name is `omarchy-excalidraw`. Hyprland `app_id` is `omarchy-excalidraw`. IPC target is `excalidraw`.
- `manifest.json` uses `schemaVersion: 1`, `kinds: ["panel", "service"]`, `keepLoaded: true`, `entryPoints.panel = Plugin.qml`, `entryPoints.service = Service.qml`.
- Frontend packages are the latest compatible React 19, `@excalidraw/excalidraw`, and Vite at implementation time, installed with `pnpm` and pinned in `frontend/pnpm-lock.yaml`. As of the spec, published `@excalidraw/excalidraw` is `0.18.1`.
- `@excalidraw/cli` is pinned to `1.4.0`. The CLI requires Node.js 22 or newer and a local Chromium-family browser.
- `ThemeParse.js` is the only `colors.toml` parser. The host applies resolved theme JSON and does not parse `colors.toml`.
- No TCP port. Frontend I/O goes through `exoffBridge`. Assets and the frontend load from `exoff://app` and `exoff://asset`.
- Atomic writes use temp name `.<basename>.<pid>.tmp` in the destination directory, flush, `fsync`, rename, then `fsync` the directory.
- Autosave debounce is 1.5 seconds and runs only after the drawing has a path. Watcher events coalesce for 150 ms.
- Recent files live at `~/.config/gfaurobert.excalidraw-offline/recent.json` (at most 10 paths). Library lives at `~/.config/gfaurobert.excalidraw-offline/library.excalidrawlib`. Migration marker is `~/.config/gfaurobert.excalidraw-offline/migrated`. Runtime sockets and theme JSON live under `$XDG_RUNTIME_DIR/gfaurobert.excalidraw-offline/`.
- A missing open path is an error. The plugin does not create the file. Callers pass an absolute path.
- `Ctrl+W` returns to the start screen. `Ctrl+Q` quits the host process. Reload on a dirty canvas shows the conflict prompt and does not autosave first. After Cancel on a dirty conflict, autosave stays paused until explicit Save or Reload.
- Live reload preserves pan and zoom. The first open scrolls to content. A theme change updates chrome and does not mark the drawing dirty.
- The repository root is the plugin root. `node_modules` stays out of the installed tree. Omarchy rejects symlinks inside a plugin folder. The CLI runtime is a symlink-free tree under `cli/runtime/`.
- The build does not install a system package, does not write Hyprland bindings, and does not publish a web app.
- Do not publish a web app. This is a native desktop plugin.

---

## File Structure

Repository root is the plugin root. Create every path below. Each file has one responsibility.

```text
.gitignore
LICENSE
README.md
Makefile
manifest.json
Plugin.qml
Service.qml
ThemeParse.js
PayloadParse.js
WindowMap.js
bin/excalidraw
scripts/install.sh
scripts/cli-smoke.sh
host/CMakeLists.txt
host/src/main.cpp
host/src/scheme_handler.h
host/src/scheme_handler.cpp
host/src/bridge.h
host/src/bridge.cpp
host/src/scene_io.h
host/src/scene_io.cpp
host/src/file_watch.h
host/src/file_watch.cpp
host/src/theme_apply.h
host/src/theme_apply.cpp
host/src/recent_store.h
host/src/recent_store.cpp
host/src/control_socket.h
host/src/control_socket.cpp
host/qml/HostWindow.qml
frontend/package.json
frontend/pnpm-lock.yaml
frontend/tsconfig.json
frontend/tsconfig.app.json
frontend/tsconfig.node.json
frontend/vite.config.ts
frontend/index.html
frontend/src/main.tsx
frontend/src/index.css
frontend/src/vite-env.d.ts
frontend/src/bridge/exoff-bridge.ts
frontend/src/lib/reload-guard.ts
frontend/src/lib/scene-serialize.ts
frontend/src/lib/theme.ts
frontend/src/lib/autosave.ts
frontend/src/StartScreen.tsx
frontend/src/Header.tsx
frontend/src/ConflictPrompt.tsx
frontend/src/App.tsx
frontend/src/offline-export-download-hook.ts
frontend/src/lib/reload-guard.test.ts
frontend/src/lib/scene-serialize.test.ts
frontend/src/lib/theme.test.ts
frontend/src/lib/autosave.test.ts
frontend/src/bridge/exoff-bridge.test.ts
cli/package.json
cli/pnpm-lock.yaml
tests/test_theme_parse.js
tests/test_payload_parse.js
tests/test_window_map.js
tests/test_scene_io.cpp
tests/test_own_write.cpp
tests/test_recent_migration.cpp
tests/test_path_confine.cpp
tests/fixtures/colors-dark.toml
tests/fixtures/colors-legacy.toml
tests/fixtures/colors-invalid.toml
tests/fixtures/scene-minimal.excalidraw
tests/fixtures/scene-embedded-image.excalidraw
tests/fixtures/scene-missing-asset.excalidraw
tests/fixtures/scene-escape-asset.excalidraw
tests/fixtures/scene-corrupt.excalidraw
tests/fixtures/flow.mmd
tests/fixtures/diagram.json
docs/superpowers/specs/2026-12-21-excalidraw-omarchy-plugin-design.md
docs/superpowers/plans/2026-12-21-excalidraw-omarchy-plugin.md
```

| File | Responsibility |
| --- | --- |
| `.gitignore` | Ignore `host/build/`, `frontend/node_modules/`, `frontend/dist/`, `cli/node_modules/`, `cli/runtime/`. |
| `LICENSE` | MIT license text, matching `manifest.json`. |
| `README.md` | Install, build, summon, IPC, CLI, and verification instructions. |
| `Makefile` | `make build` and `make test`. |
| `manifest.json` | Omarchy plugin manifest. |
| `Plugin.qml` | Panel summon shim. Parses payload, calls the service, hides itself. |
| `Service.qml` | Theme watch, window map, host spawn/focus/reap, IPC target `excalidraw`. |
| `ThemeParse.js` | Only `colors.toml` parser. Dual QML/Node export. |
| `PayloadParse.js` | Summon payload parser used by `Plugin.qml` and Node tests. |
| `WindowMap.js` | Pure spawn/focus/rekey decisions used by `Service.qml` and Node tests. |
| `bin/excalidraw` | Wrapper that execs the pinned `@excalidraw/cli` runtime. |
| `scripts/install.sh` | Build, then place the plugin at `~/.config/omarchy/plugins/gfaurobert.excalidraw-offline`. |
| `scripts/cli-smoke.sh` | PNG, SVG, and Mermaid smoke tests against `bin/excalidraw`. |
| `host/CMakeLists.txt` | Builds `exoff_core`, CTest binaries, and `omarchy-excalidraw`. |
| `host/src/scene_io.*` | Atomic writes, SHA-256, scene read/write, asset confinement. |
| `host/src/recent_store.*` | Recent files, library persistence, one-time migration. |
| `host/src/scheme_handler.*` | `exoff://app` and `exoff://asset` request handler. |
| `host/src/file_watch.*` | `QFileSystemWatcher` for file, parent directory, and `assets/`. |
| `host/src/theme_apply.*` | Load resolved theme JSON written by the service. |
| `host/src/control_socket.*` | Unix socket server, newline-delimited JSON commands and events. |
| `host/src/bridge.*` | `QObject` published as `exoffBridge`. |
| `host/src/main.cpp` | Scheme registration, `QtWebEngineQuick::initialize()`, `QGuiApplication`, QML load. |
| `host/qml/HostWindow.qml` | Resizable window, `WebEngineView`, `WebChannel`. |
| `frontend/src/bridge/exoff-bridge.ts` | Only module that touches `qt.webChannelTransport`. |
| `frontend/src/lib/reload-guard.ts` | Clean reload vs dirty conflict decision. |
| `frontend/src/lib/scene-serialize.ts` | Strip `collaborators`, keep image `dataURL`s for the host write. |
| `frontend/src/lib/theme.ts` | Map resolved tokens to CSS variables and Excalidraw `theme`. |
| `frontend/src/lib/autosave.ts` | 1.5 s debounce helper and pause rules. |
| `frontend/src/StartScreen.tsx` | New / Open / Recent. |
| `frontend/src/Header.tsx` | Filename, dirty marker, live-sync status, Reload, theme preview toggle. |
| `frontend/src/ConflictPrompt.tsx` | Reload & discard / Keep mine & save / Cancel. |
| `frontend/src/App.tsx` | Canvas lifecycle, shortcuts, autosave, reload, unsaved gate. |
| `frontend/src/offline-export-download-hook.ts` | Route PNG/SVG export through native save dialogs. |
| `cli/package.json` | Pins `@excalidraw/cli` to `1.4.0`. |
| `tests/test_theme_parse.js` | Node tests for `ThemeParse.js`. |
| `tests/test_payload_parse.js` | Node tests for summon payload parsing. |
| `tests/test_window_map.js` | Node tests for spawn/focus/rekey rules. |
| `tests/test_scene_io.cpp` | Atomic write and scene read CTests. |
| `tests/test_own_write.cpp` | SHA-256 own-write suppression CTests. |
| `tests/test_recent_migration.cpp` | Recent/library migration CTests. |
| `tests/test_path_confine.cpp` | `..` and escape rejection CTests. |

Generated and not committed as source: `host/build/`, `frontend/dist/`, `frontend/node_modules/`, `cli/node_modules/`, `cli/runtime/`. Commit `frontend/pnpm-lock.yaml` and `cli/pnpm-lock.yaml`.

### Shared interfaces

These names and types are the contract between tasks. Later tasks consume them exactly as written here.

`ThemeParse.js`:

```javascript
parseColorsToml(text: string): {
  mode: "dark" | "light",
  excalidrawTheme: "dark" | "light",
  background: string,
  dark_background: string,
  darker_background: string,
  foreground: string,
  accent: string,
  selection: string,
  muted: string
}
themeToJson(theme: object): string
FALLBACK_THEME: object
```

`PayloadParse.js`:

```javascript
parseSummonPayload(payloadJson: string): { ok: true, path: string | null } | { ok: false, error: string }
```

`WindowMap.js`:

```javascript
decideSpawn(map: object, request: object): { action: "focus" | "spawn" | "sendOpen" | "error", key: string, error: string }
rekeyWindow(map: object, fromKey: string, toPath: string | null, pid: number): { map: object, conflictKey: string | null }
removePid(map: object, pid: number): object
listWindows(map: object): Array<{ path: string | null, pid: number, kind: "file" | "start" | "untitled" }>
```

C++ `exoff` namespace in `host/src/scene_io.h` and `host/src/recent_store.h`:

```cpp
QString sha256Hex(const QByteArray &bytes);
bool isOwnWrite(const QByteArray &diskBytes, const QString &lastWrittenSha256);
bool atomicWrite(const QString &destPath, const QByteArray &bytes, QString *error);
bool confinePath(const QString &root, const QString &candidate, QString *resolved, QString *error);
SceneReadResult readScene(const QString &path);
SceneWriteResult writeScene(const QString &path, const QByteArray &sceneJson);
SceneWriteResult autosaveScene(const QString &path, const QByteArray &sceneJson, const QString &lastWrittenSha256);
void migrateIfNeeded(const QString &newConfigDir, const QString &oldConfigDir);
RecentList loadRecent(const QString &configDir);
void touchRecent(const QString &configDir, const QString &path);
void removeRecent(const QString &configDir, const QString &path);
QByteArray readLibrary(const QString &configDir);
bool writeLibrary(const QString &configDir, const QByteArray &libraryJson, QString *error);
```

`exoffBridge` slots, each returning a JSON string:

```text
readScene(path) writeScene(path, sceneJson) autosaveScene(path, sceneJson)
pickOpen() pickSave(suggestedPath) pickExport(suggestedPath, format)
writeExport(path, base64, format) confirmUnsaved(filename)
listRecent() touchRecent(path) removeRecent(path)
readLibrary() writeLibrary(libraryJson)
setWindowTitle(title) log(level, message) closeWindow() ready()
diskSha256(path) setDocumentPath(path) beginUntitled()
```

`exoffBridge` signals: `themeChanged(themeJson)`, `fileChanged(payloadJson)`, `assetChanged(payloadJson)`, `controlCommand(payloadJson)`.

Host command line:

```text
omarchy-excalidraw [--file <absolute-path>] [--new] --control-socket <path> --theme-file <path>
```

Control socket commands: `focus`, `reload`, `theme`, `open` with optional `path`. Events: `ready`, `pathChanged`, `closed`.

---

### Task 1: Shared theme parser `ThemeParse.js`

**Files:**
- Create: `.gitignore`
- Create: `tests/fixtures/colors-dark.toml`
- Create: `tests/fixtures/colors-legacy.toml`
- Create: `tests/fixtures/colors-invalid.toml`
- Create: `tests/test_theme_parse.js`
- Create: `ThemeParse.js`

**Interfaces:**
- Consumes: nothing from earlier tasks
- Produces: `parseColorsToml(text)`, `themeToJson(theme)`, `FALLBACK_THEME` as defined in Shared interfaces

- [ ] **Step 1: Write `.gitignore` and theme fixtures**

Create `.gitignore`:

```gitignore
host/build/
frontend/node_modules/
frontend/dist/
cli/node_modules/
cli/runtime/
*.tmp
```

Create `tests/fixtures/colors-dark.toml`:

```toml
mode = "dark"
background = "#1a1b26"
dark_background = "#13141c"
darker_background = "#0e0e14"
foreground = "#a9b1d6"
accent = "#7aa2f7"
selection = "#292e42"
muted = "#414868"
```

Create `tests/fixtures/colors-legacy.toml`:

```toml
theme_type = "light"
background = "#ffffff"
foreground = "#1e1e1e"
accent = "#1971c2"
```

Create `tests/fixtures/colors-invalid.toml`:

```toml
mode = "neon"
background = "blue"
dark_background = "#13141c"
foreground = "#a9b1d6"
accent = "#7aa2f7"
selection = "#292e42"
muted = "#414868"
```

- [ ] **Step 2: Write the failing theme parser tests**

Create `tests/test_theme_parse.js`:

```javascript
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadThemeParse() {
  const source = fs.readFileSync(path.join(__dirname, "..", "ThemeParse.js"), "utf8")
    .replace(/^\s*\.pragma library\s*/, "");
  const module = { exports: {} };
  vm.runInNewContext(source, { module, exports: module.exports });
  return module.exports;
}

const themeParse = loadThemeParse();

function fixture(name) {
  return fs.readFileSync(path.join(__dirname, "fixtures", name), "utf8");
}

describe("parseColorsToml", () => {
  it("reads every consumed key from a complete dark theme", () => {
    const theme = themeParse.parseColorsToml(fixture("colors-dark.toml"));
    assert.equal(theme.mode, "dark");
    assert.equal(theme.excalidrawTheme, "dark");
    assert.equal(theme.background, "#1a1b26");
    assert.equal(theme.dark_background, "#13141c");
    assert.equal(theme.darker_background, "#0e0e14");
    assert.equal(theme.foreground, "#a9b1d6");
    assert.equal(theme.accent, "#7aa2f7");
    assert.equal(theme.selection, "#292e42");
    assert.equal(theme.muted, "#414868");
  });

  it("uses legacy theme_type when mode is missing and maps light", () => {
    const theme = themeParse.parseColorsToml(fixture("colors-legacy.toml"));
    assert.equal(theme.mode, "light");
    assert.equal(theme.excalidrawTheme, "light");
    assert.equal(theme.background, "#ffffff");
    assert.equal(theme.foreground, "#1e1e1e");
    assert.equal(theme.accent, "#1971c2");
    assert.equal(theme.dark_background, themeParse.FALLBACK_THEME.dark_background);
  });

  it("treats a missing mode and missing theme_type as dark", () => {
    const theme = themeParse.parseColorsToml('background = "#1a1b26"\n');
    assert.equal(theme.mode, "dark");
    assert.equal(theme.excalidrawTheme, "dark");
  });

  it("ignores invalid mode and invalid color keys and uses fallbacks", () => {
    const theme = themeParse.parseColorsToml(fixture("colors-invalid.toml"));
    assert.equal(theme.mode, "dark");
    assert.equal(theme.background, themeParse.FALLBACK_THEME.background);
    assert.equal(theme.dark_background, "#13141c");
    assert.equal(theme.darker_background, themeParse.FALLBACK_THEME.darker_background);
  });

  it("returns the fallback theme for empty input", () => {
    const theme = themeParse.parseColorsToml("");
    assert.deepEqual(theme, {
      ...themeParse.FALLBACK_THEME,
      excalidrawTheme: "dark",
    });
  });

  it("serializes the resolved theme as JSON", () => {
    const theme = themeParse.parseColorsToml(fixture("colors-dark.toml"));
    const parsed = JSON.parse(themeParse.themeToJson(theme));
    assert.equal(parsed.accent, "#7aa2f7");
    assert.equal(parsed.excalidrawTheme, "dark");
  });
});
```

- [ ] **Step 3: Run the theme tests and confirm they fail**

Run:

```bash
node --test tests/test_theme_parse.js
```

Expected: FAIL with `ENOENT` because `ThemeParse.js` does not exist.

- [ ] **Step 4: Implement `ThemeParse.js`**

Create `ThemeParse.js`:

```javascript
.pragma library

var FALLBACK_THEME = {
  mode: "dark",
  background: "#1a1b26",
  dark_background: "#13141c",
  darker_background: "#0e0e14",
  foreground: "#a9b1d6",
  accent: "#7aa2f7",
  selection: "#292e42",
  muted: "#414868"
};

function isHexColor(value) {
  return typeof value === "string" && /^#[0-9A-Fa-f]{6}$/.test(value);
}

function stripComment(line) {
  var inQuote = false;
  var quote = "";
  var out = "";
  for (var i = 0; i < line.length; i++) {
    var ch = line.charAt(i);
    if ((ch === '"' || ch === "'") && (!inQuote || quote === ch)) {
      inQuote = !inQuote;
      quote = inQuote ? ch : "";
      out += ch;
      continue;
    }
    if (ch === "#" && !inQuote) break;
    out += ch;
  }
  return out;
}

function unquote(value) {
  if (value.length >= 2) {
    var first = value.charAt(0);
    var last = value.charAt(value.length - 1);
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1);
    }
  }
  return value;
}

function readTomlMap(text) {
  var values = {};
  var lines = String(text || "").split(/\r?\n/);
  for (var i = 0; i < lines.length; i++) {
    var line = stripComment(lines[i]).trim();
    if (!line) continue;
    var eq = line.indexOf("=");
    if (eq < 0) continue;
    var key = line.slice(0, eq).trim();
    var value = unquote(line.slice(eq + 1).trim());
    values[key] = value;
  }
  return values;
}

function resolveMode(values) {
  if (values.mode === "light" || values.mode === "dark") return values.mode;
  if (values.theme_type === "light" || values.theme_type === "dark") return values.theme_type;
  return "dark";
}

function resolveColor(values, key) {
  if (isHexColor(values[key])) return values[key];
  return FALLBACK_THEME[key];
}

function parseColorsToml(text) {
  var values = readTomlMap(text);
  var mode = resolveMode(values);
  return {
    mode: mode,
    excalidrawTheme: mode === "light" ? "light" : "dark",
    background: resolveColor(values, "background"),
    dark_background: resolveColor(values, "dark_background"),
    darker_background: resolveColor(values, "darker_background"),
    foreground: resolveColor(values, "foreground"),
    accent: resolveColor(values, "accent"),
    selection: resolveColor(values, "selection"),
    muted: resolveColor(values, "muted")
  };
}

function themeToJson(theme) {
  return JSON.stringify(theme);
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    FALLBACK_THEME: FALLBACK_THEME,
    parseColorsToml: parseColorsToml,
    themeToJson: themeToJson
  };
}
```

- [ ] **Step 5: Run the theme tests and confirm they pass**

Run:

```bash
node --test tests/test_theme_parse.js
```

Expected: PASS, 6 tests, 0 failed.

- [ ] **Step 6: Commit**

```bash
git add .gitignore ThemeParse.js tests/test_theme_parse.js tests/fixtures/colors-dark.toml tests/fixtures/colors-legacy.toml tests/fixtures/colors-invalid.toml
git commit -m "feat: add ThemeParse.js colors.toml parser"
```

---

### Task 2: Qt6 C++ file, asset, atomic I/O, and SHA-256 own-write core

**Files:**
- Create: `host/CMakeLists.txt`
- Create: `host/src/scene_io.h`
- Create: `host/src/scene_io.cpp`
- Create: `host/src/recent_store.h`
- Create: `host/src/recent_store.cpp`
- Create: `tests/test_scene_io.cpp`
- Create: `tests/test_own_write.cpp`
- Create: `tests/test_recent_migration.cpp`
- Create: `tests/test_path_confine.cpp`
- Create: `tests/fixtures/scene-minimal.excalidraw`
- Create: `tests/fixtures/scene-embedded-image.excalidraw`
- Create: `tests/fixtures/scene-missing-asset.excalidraw`
- Create: `tests/fixtures/scene-escape-asset.excalidraw`
- Create: `tests/fixtures/scene-corrupt.excalidraw`

**Interfaces:**
- Consumes: nothing from Task 1
- Produces: `sha256Hex`, `isOwnWrite`, `atomicWrite`, `confinePath`, `readScene`, `writeScene`, `autosaveScene`, `mimeExtension`, `migrateIfNeeded`, `loadRecent`, `touchRecent`, `removeRecent`, `readLibrary`, `writeLibrary`, `defaultConfigDir`, `legacyConfigDir`

- [ ] **Step 1: Write scene fixtures**

Create `tests/fixtures/scene-minimal.excalidraw`:

```json
{
  "type": "excalidraw",
  "version": 2,
  "source": "https://excalidraw.com",
  "elements": [
    {
      "id": "rect1",
      "type": "rectangle",
      "x": 10,
      "y": 20,
      "width": 100,
      "height": 80,
      "isDeleted": false
    }
  ],
  "appState": {
    "viewBackgroundColor": "#ffffff",
    "collaborators": {}
  },
  "files": {}
}
```

Create `tests/fixtures/scene-embedded-image.excalidraw`:

```json
{
  "type": "excalidraw",
  "version": 2,
  "source": "excalidraw-offline-bin",
  "elements": [
    {
      "id": "img1",
      "type": "image",
      "fileId": "fileaaa",
      "x": 0,
      "y": 0,
      "width": 1,
      "height": 1,
      "isDeleted": false
    }
  ],
  "appState": {},
  "files": {
    "fileaaa": {
      "id": "fileaaa",
      "mimeType": "image/png",
      "dataURL": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "created": 1
    }
  }
}
```

Create `tests/fixtures/scene-missing-asset.excalidraw`:

```json
{
  "type": "excalidraw",
  "version": 2,
  "source": "gfaurobert.excalidraw-offline",
  "elements": [
    {
      "id": "img1",
      "type": "image",
      "fileId": "filebbb",
      "x": 0,
      "y": 0,
      "width": 1,
      "height": 1,
      "isDeleted": false
    }
  ],
  "appState": {},
  "files": {
    "filebbb": {
      "id": "filebbb",
      "mimeType": "image/png",
      "path": "assets/filebbb.png",
      "created": 1
    }
  }
}
```

Create `tests/fixtures/scene-escape-asset.excalidraw`:

```json
{
  "type": "excalidraw",
  "version": 2,
  "source": "gfaurobert.excalidraw-offline",
  "elements": [],
  "appState": {},
  "files": {
    "fileccc": {
      "id": "fileccc",
      "mimeType": "image/png",
      "path": "../secret.png",
      "created": 1
    }
  }
}
```

Create `tests/fixtures/scene-corrupt.excalidraw`:

```text
{ this is not json
```

- [ ] **Step 2: Write the failing C++ tests**

Create `tests/test_own_write.cpp`:

```cpp
#include <QtTest>
#include "scene_io.h"

class TestOwnWrite : public QObject {
  Q_OBJECT
private slots:
  void hashesKnownBytes() {
    QCOMPARE(exoff::sha256Hex(QByteArray("abc")),
             QString("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"));
  }

  void ignoresMatchingDiskBytes() {
    const QByteArray bytes("{\"type\":\"excalidraw\"}\n");
    const QString hash = exoff::sha256Hex(bytes);
    QVERIFY(exoff::isOwnWrite(bytes, hash));
  }

  void reportsDifferentBytesAsExternal() {
    const QString hash = exoff::sha256Hex(QByteArray("one"));
    QVERIFY(!exoff::isOwnWrite(QByteArray("two"), hash));
  }
};

QTEST_MAIN(TestOwnWrite)
#include "test_own_write.moc"
```

Create `tests/test_path_confine.cpp`:

```cpp
#include <QtTest>
#include <QDir>
#include <QTemporaryDir>
#include "scene_io.h"

class TestPathConfine : public QObject {
  Q_OBJECT
private slots:
  void acceptsChildPath() {
    QTemporaryDir dir;
    QVERIFY(dir.isValid());
    QString resolved;
    QString error;
    QVERIFY(exoff::confinePath(dir.path(), dir.path() + "/assets/file.png", &resolved, &error));
    QVERIFY(resolved.startsWith(dir.path()));
  }

  void rejectsParentEscape() {
    QTemporaryDir dir;
    QVERIFY(dir.isValid());
    QString resolved;
    QString error;
    QVERIFY(!exoff::confinePath(dir.path(), dir.path() + "/../secret.png", &resolved, &error));
    QVERIFY(error.contains("escape") || error.contains(".."));
  }

  void rejectsDotDotSegment() {
    QTemporaryDir dir;
    QString resolved;
    QString error;
    QVERIFY(!exoff::confinePath(dir.path(), QString("assets/../../etc/passwd"), &resolved, &error));
  }
};

QTEST_MAIN(TestPathConfine)
#include "test_path_confine.moc"
```

Create `tests/test_scene_io.cpp`:

```cpp
#include <QtTest>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QTemporaryDir>
#include "scene_io.h"

static QByteArray readAll(const QString &path) {
  QFile file(path);
  if (!file.open(QIODevice::ReadOnly)) return {};
  return file.readAll();
}

class TestSceneIo : public QObject {
  Q_OBJECT
private slots:
  void atomicWriteReplacesDestination() {
    QTemporaryDir dir;
    const QString dest = dir.path() + "/diagram.excalidraw";
    QString error;
    QVERIFY(exoff::atomicWrite(dest, QByteArray("one\n"), &error));
    QVERIFY(exoff::atomicWrite(dest, QByteArray("two\n"), &error));
    QCOMPARE(readAll(dest), QByteArray("two\n"));
    const QString tmp = dir.path() + "/.diagram.excalidraw." + QString::number(QCoreApplication::applicationPid()) + ".tmp";
    QVERIFY(!QFileInfo::exists(tmp));
  }

  void failedWriteLeavesPreviousBytes() {
    QTemporaryDir dir;
    const QString dest = dir.path() + "/diagram.excalidraw";
    QString error;
    QVERIFY(exoff::atomicWrite(dest, QByteArray("keep\n"), &error));
    QVERIFY(QFile::setPermissions(dir.path(), QFileDevice::ReadOwner | QFileDevice::ExeOwner));
    const bool wrote = exoff::atomicWrite(dest, QByteArray("lost\n"), &error);
    QVERIFY(QFile::setPermissions(dir.path(), QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner));
    QVERIFY(!wrote);
    QCOMPARE(readAll(dest), QByteArray("keep\n"));
  }

  void readMinimalScene() {
    const auto result = exoff::readScene(QString(TEST_FIXTURE_DIR) + "/scene-minimal.excalidraw");
    QVERIFY(result.ok);
    const auto doc = QJsonDocument::fromJson(result.payloadJson);
    QCOMPARE(doc.object().value("path").toString(), QFileInfo(QString(TEST_FIXTURE_DIR) + "/scene-minimal.excalidraw").canonicalFilePath());
    QCOMPARE(doc.object().value("elements").toArray().size(), 1);
  }

  void missingAssetWarnsAndStillLoads() {
    QTemporaryDir dir;
    const QString dest = dir.path() + "/drawing.excalidraw";
    QVERIFY(QFile::copy(QString(TEST_FIXTURE_DIR) + "/scene-missing-asset.excalidraw", dest));
    const auto result = exoff::readScene(dest);
    QVERIFY(result.ok);
    QVERIFY(!result.warnings.isEmpty());
    const auto files = QJsonDocument::fromJson(result.payloadJson).object().value("files").toObject();
    QVERIFY(!files.contains("filebbb"));
  }

  void embeddedDataUrlIsAccepted() {
    const auto result = exoff::readScene(QString(TEST_FIXTURE_DIR) + "/scene-embedded-image.excalidraw");
    QVERIFY(result.ok);
    const auto files = QJsonDocument::fromJson(result.payloadJson).object().value("files").toObject();
    QVERIFY(files.value("fileaaa").toObject().value("dataURL").toString().startsWith("data:image/png"));
  }

  void escapingAssetPathIsTreatedAsMissing() {
    QTemporaryDir dir;
    const QString dest = dir.path() + "/drawing.excalidraw";
    QVERIFY(QFile::copy(QString(TEST_FIXTURE_DIR) + "/scene-escape-asset.excalidraw", dest));
    const auto result = exoff::readScene(dest);
    QVERIFY(result.ok);
    QVERIFY(!result.warnings.isEmpty());
  }

  void corruptJsonReturnsErrorAndNoPartialScene() {
    const auto result = exoff::readScene(QString(TEST_FIXTURE_DIR) + "/scene-corrupt.excalidraw");
    QVERIFY(!result.ok);
    QVERIFY(result.payloadJson.isEmpty());
    QVERIFY(!result.error.isEmpty());
  }

  void writeSceneStripsCollaboratorsAndWritesAssets() {
    QTemporaryDir dir;
    const QString dest = dir.path() + "/drawing.excalidraw";
    const QByteArray scene = R"({
      "elements": [],
      "appState": { "viewBackgroundColor": "#ffffff", "collaborators": { "a": 1 } },
      "files": {
        "fileaaa": {
          "id": "fileaaa",
          "mimeType": "image/png",
          "dataURL": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
          "created": 1
        }
      }
    })";
    const auto written = exoff::writeScene(dest, scene);
    QVERIFY(written.ok);
    const QByteArray disk = readAll(dest);
    QVERIFY(disk.endsWith('\n'));
    const auto obj = QJsonDocument::fromJson(disk).object();
    QCOMPARE(obj.value("type").toString(), QString("excalidraw"));
    QCOMPARE(obj.value("version").toInt(), 2);
    QCOMPARE(obj.value("source").toString(), QString("gfaurobert.excalidraw-offline"));
    QVERIFY(!obj.value("appState").toObject().contains("collaborators"));
    QVERIFY(!obj.value("files").toObject().value("fileaaa").toObject().contains("dataURL"));
    QCOMPARE(obj.value("files").toObject().value("fileaaa").toObject().value("path").toString(),
             QString("assets/fileaaa.png"));
    QVERIFY(QFileInfo::exists(dir.path() + "/assets/fileaaa.png"));
    QCOMPARE(written.sha256, exoff::sha256Hex(disk));
  }

  void autosaveRefusesWhenDiskHashChanged() {
    QTemporaryDir dir;
    const QString dest = dir.path() + "/drawing.excalidraw";
    QString error;
    QVERIFY(exoff::atomicWrite(dest, QByteArray("{\"type\":\"excalidraw\",\"version\":2,\"elements\":[],\"appState\":{},\"files\":{}}\n"), &error));
    const QString last = exoff::sha256Hex(readAll(dest));
    QVERIFY(exoff::atomicWrite(dest, QByteArray("{\"type\":\"excalidraw\",\"version\":2,\"elements\":[1],\"appState\":{},\"files\":{}}\n"), &error));
    const auto result = exoff::autosaveScene(dest, QByteArray("{\"elements\":[],\"appState\":{},\"files\":{}}"), last);
    QVERIFY(!result.ok);
    QVERIFY(result.conflict);
    QCOMPARE(QJsonDocument::fromJson(readAll(dest)).object().value("elements").toArray().size(), 1);
  }
};

QTEST_MAIN(TestSceneIo)
#include "test_scene_io.moc"
```

Create `tests/test_recent_migration.cpp`:

```cpp
#include <QtTest>
#include <QDir>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QTemporaryDir>
#include "recent_store.h"

static void writeFile(const QString &path, const QByteArray &bytes) {
  QDir().mkpath(QFileInfo(path).absolutePath());
  QFile file(path);
  QVERIFY(file.open(QIODevice::WriteOnly | QIODevice::Truncate));
  QCOMPARE(file.write(bytes), bytes.size());
}

class TestRecentMigration : public QObject {
  Q_OBJECT
private slots:
  void importsRecentAndLibraryWhenDestinationAbsent() {
    QTemporaryDir oldDir;
    QTemporaryDir newDir;
    const QString existing = newDir.path() + "/kept.excalidraw";
    writeFile(existing, "{}\n");
    writeFile(oldDir.path() + "/recent.json",
              QByteArray("{\"version\":1,\"paths\":[\"") + existing.toUtf8() + "\",\"/missing.excalidraw\"]}");
    writeFile(oldDir.path() + "/library.excalidrawlib", "{\"type\":\"excalidrawlib\",\"version\":2,\"libraryItems\":[]}\n");

    exoff::migrateIfNeeded(newDir.path(), oldDir.path());

    const auto recent = exoff::loadRecent(newDir.path());
    QCOMPARE(recent.paths.size(), 1);
    QCOMPARE(recent.paths.at(0), existing);
    QVERIFY(QFile::exists(newDir.path() + "/library.excalidrawlib"));
    QVERIFY(QFile::exists(newDir.path() + "/migrated"));
    QVERIFY(QFile::exists(oldDir.path() + "/recent.json"));
    QVERIFY(QFile::exists(oldDir.path() + "/library.excalidrawlib"));
  }

  void doesNotOverwriteExistingDestinationFiles() {
    QTemporaryDir oldDir;
    QTemporaryDir newDir;
    writeFile(oldDir.path() + "/recent.json", "{\"version\":1,\"paths\":[\"/old.excalidraw\"]}");
    writeFile(newDir.path() + "/recent.json", "{\"version\":1,\"paths\":[\"/new.excalidraw\"]}");
    writeFile(oldDir.path() + "/library.excalidrawlib", "old-lib");
    writeFile(newDir.path() + "/library.excalidrawlib", "new-lib");

    exoff::migrateIfNeeded(newDir.path(), oldDir.path());

    QCOMPARE(exoff::loadRecent(newDir.path()).paths, QStringList{"/new.excalidraw"});
    QFile lib(newDir.path() + "/library.excalidrawlib");
    QVERIFY(lib.open(QIODevice::ReadOnly));
    QCOMPARE(lib.readAll(), QByteArray("new-lib"));
  }

  void capsRecentAtTenAndMovesTouchedPathToFront() {
    QTemporaryDir dir;
    for (int i = 0; i < 12; i++) {
      const QString path = dir.path() + QString("/f%1.excalidraw").arg(i);
      writeFile(path, "{}\n");
      exoff::touchRecent(dir.path(), path);
    }
    auto recent = exoff::loadRecent(dir.path());
    QCOMPARE(recent.paths.size(), 10);
    QCOMPARE(recent.paths.first(), dir.path() + "/f11.excalidraw");
    exoff::touchRecent(dir.path(), dir.path() + "/f5.excalidraw");
    recent = exoff::loadRecent(dir.path());
    QCOMPARE(recent.paths.first(), dir.path() + "/f5.excalidraw");
    QCOMPARE(recent.paths.size(), 10);
  }

  void missingOrCorruptRecentIsEmpty() {
    QTemporaryDir dir;
    QCOMPARE(exoff::loadRecent(dir.path()).paths.size(), 0);
    writeFile(dir.path() + "/recent.json", "nope");
    QCOMPARE(exoff::loadRecent(dir.path()).paths.size(), 0);
  }

  void writesMigrationMarkerWhenSourcesAreAbsent() {
    QTemporaryDir oldDir;
    QTemporaryDir newDir;
    exoff::migrateIfNeeded(newDir.path(), oldDir.path());
    QVERIFY(QFile::exists(newDir.path() + "/migrated"));
    exoff::migrateIfNeeded(newDir.path(), oldDir.path());
    QVERIFY(QFile::exists(newDir.path() + "/migrated"));
  }

  void libraryRoundTrip() {
    QTemporaryDir dir;
    QString error;
    QVERIFY(exoff::writeLibrary(dir.path(), QByteArray("{\"libraryItems\":[1]}"), &error));
    QCOMPARE(exoff::readLibrary(dir.path()), QByteArray("{\"libraryItems\":[1]}"));
  }
};

QTEST_MAIN(TestRecentMigration)
#include "test_recent_migration.moc"
```

- [ ] **Step 3: Write `host/CMakeLists.txt` so the tests can compile**

Create `host/CMakeLists.txt`:

```cmake
cmake_minimum_required(VERSION 3.21)
project(omarchy-excalidraw LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_AUTOMOC ON)
set(CMAKE_AUTORCC ON)

find_package(Qt6 REQUIRED COMPONENTS Core Test)

set(EXOFF_CORE_SOURCES
  src/scene_io.cpp
  src/recent_store.cpp
)

add_library(exoff_core STATIC ${EXOFF_CORE_SOURCES})
target_include_directories(exoff_core PUBLIC src)
target_link_libraries(exoff_core PUBLIC Qt6::Core)

set(TEST_FIXTURE_DIR "${CMAKE_SOURCE_DIR}/../tests/fixtures")

function(exoff_add_test name)
  add_executable(${name} ../tests/${name}.cpp)
  target_link_libraries(${name} PRIVATE exoff_core Qt6::Test)
  target_compile_definitions(${name} PRIVATE TEST_FIXTURE_DIR="${TEST_FIXTURE_DIR}")
  add_test(NAME ${name} COMMAND ${name})
endfunction()

enable_testing()
exoff_add_test(test_scene_io)
exoff_add_test(test_own_write)
exoff_add_test(test_recent_migration)
exoff_add_test(test_path_confine)
```

- [ ] **Step 4: Run the tests and confirm they fail to link**

Run:

```bash
cmake -S host -B host/build -DCMAKE_BUILD_TYPE=Debug
cmake --build host/build
```

Expected: FAIL because `scene_io.h`, `scene_io.cpp`, `recent_store.h`, and `recent_store.cpp` do not exist yet.

- [ ] **Step 5: Implement `scene_io` and `recent_store`**

Create `host/src/scene_io.h`:

```cpp
#pragma once

#include <QByteArray>
#include <QString>
#include <QStringList>

namespace exoff {

struct SceneReadResult {
  bool ok = false;
  QString error;
  QByteArray payloadJson;
  QStringList warnings;
  QString sha256;
};

struct SceneWriteResult {
  bool ok = false;
  bool conflict = false;
  QString error;
  QString sha256;
};

QString sha256Hex(const QByteArray &bytes);
bool isOwnWrite(const QByteArray &diskBytes, const QString &lastWrittenSha256);
bool atomicWrite(const QString &destPath, const QByteArray &bytes, QString *error);
bool confinePath(const QString &root, const QString &candidate, QString *resolved, QString *error);
SceneReadResult readScene(const QString &path);
SceneWriteResult writeScene(const QString &path, const QByteArray &sceneJson);
SceneWriteResult autosaveScene(const QString &path, const QByteArray &sceneJson, const QString &lastWrittenSha256);
QString mimeExtension(const QString &mimeType);

}
```

Create `host/src/recent_store.h`:

```cpp
#pragma once

#include <QByteArray>
#include <QString>
#include <QStringList>

namespace exoff {

struct RecentList {
  QStringList paths;
};

void migrateIfNeeded(const QString &newConfigDir, const QString &oldConfigDir);
RecentList loadRecent(const QString &configDir);
void touchRecent(const QString &configDir, const QString &path);
void removeRecent(const QString &configDir, const QString &path);
QByteArray readLibrary(const QString &configDir);
bool writeLibrary(const QString &configDir, const QByteArray &libraryJson, QString *error);
QString defaultConfigDir();
QString legacyConfigDir();

}
```

Create `host/src/scene_io.cpp`:

```cpp
#include "scene_io.h"

#include <QCoreApplication>
#include <QCryptographicHash>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <fcntl.h>
#include <unistd.h>

namespace exoff {
namespace {

bool fsyncFd(int fd) {
  return fd >= 0 && ::fsync(fd) == 0;
}

bool fsyncDirectory(const QString &dirPath) {
  const int fd = ::open(QFile::encodeName(dirPath).constData(), O_RDONLY | O_DIRECTORY);
  if (fd < 0) return false;
  const bool ok = fsyncFd(fd);
  ::close(fd);
  return ok;
}

QByteArray readFile(const QString &path, QString *error) {
  QFile file(path);
  if (!file.open(QIODevice::ReadOnly)) {
    if (error) *error = file.errorString();
    return {};
  }
  return file.readAll();
}

QString dataUrlFromBytes(const QString &mimeType, const QByteArray &bytes) {
  return QString("data:%1;base64,%2").arg(mimeType, QString::fromLatin1(bytes.toBase64()));
}

bool decodeDataUrl(const QString &dataUrl, QByteArray *bytes, QString *mimeType) {
  const int comma = dataUrl.indexOf(',');
  if (!dataUrl.startsWith("data:") || comma < 0) return false;
  const QString header = dataUrl.mid(5, comma - 5);
  *mimeType = header.section(';', 0, 0);
  const QByteArray payload = dataUrl.mid(comma + 1).toLatin1();
  *bytes = header.contains("base64") ? QByteArray::fromBase64(payload) : QByteArray::fromPercentEncoding(payload);
  return true;
}

}  // namespace

QString sha256Hex(const QByteArray &bytes) {
  return QString::fromLatin1(QCryptographicHash::hash(bytes, QCryptographicHash::Sha256).toHex());
}

bool isOwnWrite(const QByteArray &diskBytes, const QString &lastWrittenSha256) {
  return !lastWrittenSha256.isEmpty() && sha256Hex(diskBytes) == lastWrittenSha256;
}

QString mimeExtension(const QString &mimeType) {
  const QString mime = mimeType.toLower();
  if (mime == "image/png") return "png";
  if (mime == "image/jpeg") return "jpg";
  if (mime == "image/jpg") return "jpg";
  if (mime == "image/gif") return "gif";
  if (mime == "image/webp") return "webp";
  if (mime == "image/svg+xml") return "svg";
  return "bin";
}

bool confinePath(const QString &root, const QString &candidate, QString *resolved, QString *error) {
  const QString cleanRoot = QDir(root).absolutePath();
  if (candidate.contains("..")) {
    if (error) *error = "path contains ..";
    return false;
  }
  const QString joined = QDir::isAbsolutePath(candidate) ? QDir::cleanPath(candidate)
                                                        : QDir(cleanRoot).absoluteFilePath(candidate);
  const QString clean = QDir::cleanPath(joined);
  if (clean != cleanRoot && !clean.startsWith(cleanRoot + "/")) {
    if (error) *error = "path escapes root";
    return false;
  }
  if (resolved) *resolved = clean;
  return true;
}

bool atomicWrite(const QString &destPath, const QByteArray &bytes, QString *error) {
  const QFileInfo destInfo(destPath);
  QDir dir = destInfo.dir();
  if (!dir.exists() && !dir.mkpath(".")) {
    if (error) *error = "cannot create destination directory";
    return false;
  }
  const QString tmpPath = dir.filePath(QString(".%1.%2.tmp")
                                           .arg(destInfo.fileName())
                                           .arg(QCoreApplication::applicationPid()));
  QFile tmp(tmpPath);
  if (!tmp.open(QIODevice::WriteOnly | QIODevice::Truncate)) {
    if (error) *error = tmp.errorString();
    return false;
  }
  if (tmp.write(bytes) != bytes.size() || !tmp.flush() || !fsyncFd(tmp.handle())) {
    if (error) *error = "failed to write temporary file";
    tmp.close();
    tmp.remove();
    return false;
  }
  tmp.close();
  if (::rename(QFile::encodeName(tmpPath).constData(), QFile::encodeName(destPath).constData()) != 0) {
    if (error) *error = "atomic rename failed";
    QFile::remove(tmpPath);
    return false;
  }
  if (!fsyncDirectory(dir.absolutePath())) {
    if (error) *error = "failed to fsync destination directory";
    return false;
  }
  return true;
}

SceneReadResult readScene(const QString &path) {
  SceneReadResult result;
  QString error;
  const QByteArray bytes = readFile(path, &error);
  if (bytes.isEmpty() && !QFileInfo::exists(path)) {
    result.error = error.isEmpty() ? QString("cannot read %1").arg(path) : error;
    return result;
  }
  QJsonParseError parseError;
  const QJsonDocument doc = QJsonDocument::fromJson(bytes, &parseError);
  if (parseError.error != QJsonParseError::NoError || !doc.isObject()) {
    result.error = parseError.errorString();
    return result;
  }
  const QJsonObject root = doc.object();
  QJsonObject filesOut;
  QStringList warnings;
  const QJsonObject files = root.value("files").toObject();
  const QString drawingDir = QFileInfo(path).absolutePath();
  for (auto it = files.begin(); it != files.end(); ++it) {
    QJsonObject entry = it.value().toObject();
    const QString id = entry.value("id").toString(it.key());
    const QString mime = entry.value("mimeType").toString("application/octet-stream");
    if (entry.contains("dataURL") && entry.value("dataURL").toString().startsWith("data:")) {
      filesOut.insert(id, entry);
      continue;
    }
    const QString relative = entry.value("path").toString();
    QString resolved;
    QString confineError;
    if (relative.isEmpty() || !confinePath(drawingDir, relative, &resolved, &confineError) || !QFileInfo::exists(resolved)) {
      warnings.append(QString("missing asset %1").arg(relative.isEmpty() ? id : relative));
      continue;
    }
    QString readError;
    const QByteArray assetBytes = readFile(resolved, &readError);
    if (!readError.isEmpty() && assetBytes.isEmpty()) {
      warnings.append(QString("unreadable asset %1").arg(relative));
      continue;
    }
    entry.insert("dataURL", dataUrlFromBytes(mime, assetBytes));
    filesOut.insert(id, entry);
  }
  QJsonObject payload;
  payload.insert("ok", true);
  const QString canonical = QFileInfo(path).canonicalFilePath();
  payload.insert("path", canonical.isEmpty() ? QFileInfo(path).absoluteFilePath() : canonical);
  payload.insert("elements", root.value("elements").toArray());
  payload.insert("appState", root.value("appState").toObject());
  payload.insert("files", filesOut);
  QJsonArray warningArray;
  for (const QString &warning : warnings) warningArray.append(warning);
  payload.insert("warnings", warningArray);
  result.ok = true;
  result.payloadJson = QJsonDocument(payload).toJson(QJsonDocument::Compact);
  result.warnings = warnings;
  result.sha256 = sha256Hex(bytes);
  return result;
}

SceneWriteResult writeScene(const QString &path, const QByteArray &sceneJson) {
  SceneWriteResult result;
  QJsonParseError parseError;
  const QJsonDocument sceneDoc = QJsonDocument::fromJson(sceneJson, &parseError);
  if (parseError.error != QJsonParseError::NoError || !sceneDoc.isObject()) {
    result.error = parseError.errorString();
    return result;
  }
  const QJsonObject scene = sceneDoc.object();
  QJsonObject appState = scene.value("appState").toObject();
  appState.remove("collaborators");
  QJsonObject filesOut;
  const QJsonObject files = scene.value("files").toObject();
  const QString drawingDir = QFileInfo(path).absolutePath();
  const QString assetsDir = drawingDir + "/assets";
  for (auto it = files.begin(); it != files.end(); ++it) {
    QJsonObject entry = it.value().toObject();
    const QString id = entry.value("id").toString(it.key());
    const QString mime = entry.value("mimeType").toString("application/octet-stream");
    QByteArray assetBytes;
    QString decodedMime = mime;
    if (entry.contains("dataURL")) {
      if (!decodeDataUrl(entry.value("dataURL").toString(), &assetBytes, &decodedMime)) {
        result.error = QString("invalid dataURL for %1").arg(id);
        return result;
      }
    } else if (entry.contains("path")) {
      QString resolved;
      QString confineError;
      if (!confinePath(drawingDir, entry.value("path").toString(), &resolved, &confineError)) {
        result.error = confineError;
        return result;
      }
      QString readError;
      assetBytes = readFile(resolved, &readError);
    }
    const QString ext = mimeExtension(decodedMime.isEmpty() ? mime : decodedMime);
    const QString relative = QString("assets/%1.%2").arg(id, ext);
    QString writeError;
    if (!QDir().mkpath(assetsDir) || !atomicWrite(drawingDir + "/" + relative, assetBytes, &writeError)) {
      result.error = writeError.isEmpty() ? QString("failed to write asset %1").arg(id) : writeError;
      return result;
    }
    QJsonObject stored;
    stored.insert("id", id);
    stored.insert("mimeType", mime);
    stored.insert("path", relative);
    stored.insert("created", entry.value("created").toDouble(0));
    filesOut.insert(id, stored);
  }
  QJsonObject out;
  out.insert("type", "excalidraw");
  out.insert("version", 2);
  out.insert("source", "gfaurobert.excalidraw-offline");
  out.insert("elements", scene.value("elements").toArray());
  out.insert("appState", appState);
  out.insert("files", filesOut);
  QByteArray bytes = QJsonDocument(out).toJson(QJsonDocument::Indented);
  if (!bytes.endsWith('\n')) bytes.append('\n');
  QString writeError;
  if (!atomicWrite(path, bytes, &writeError)) {
    result.error = writeError;
    return result;
  }
  result.ok = true;
  result.sha256 = sha256Hex(bytes);
  return result;
}

SceneWriteResult autosaveScene(const QString &path, const QByteArray &sceneJson, const QString &lastWrittenSha256) {
  SceneWriteResult result;
  QString error;
  const QByteArray disk = readFile(path, &error);
  if (!disk.isEmpty() || QFileInfo::exists(path)) {
    const QString diskHash = sha256Hex(disk);
    if (!lastWrittenSha256.isEmpty() && diskHash != lastWrittenSha256) {
      result.conflict = true;
      result.error = "disk changed during autosave";
      result.sha256 = diskHash;
      return result;
    }
  }
  return writeScene(path, sceneJson);
}

}  // namespace exoff
```

Create `host/src/recent_store.cpp`:

```cpp
#include "recent_store.h"
#include "scene_io.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QStandardPaths>

namespace exoff {
namespace {

QString recentPath(const QString &configDir) { return configDir + "/recent.json"; }
QString libraryPath(const QString &configDir) { return configDir + "/library.excalidrawlib"; }
QString markerPath(const QString &configDir) { return configDir + "/migrated"; }

bool writeJsonFile(const QString &path, const QJsonObject &object, QString *error) {
  QByteArray bytes = QJsonDocument(object).toJson(QJsonDocument::Indented);
  if (!bytes.endsWith('\n')) bytes.append('\n');
  return atomicWrite(path, bytes, error);
}

}  // namespace

QString defaultConfigDir() {
  return QDir::homePath() + "/.config/gfaurobert.excalidraw-offline";
}

QString legacyConfigDir() {
  return QDir::homePath() + "/.config/excalidraw-offline";
}

RecentList loadRecent(const QString &configDir) {
  RecentList list;
  QFile file(recentPath(configDir));
  if (!file.open(QIODevice::ReadOnly)) return list;
  const QJsonDocument doc = QJsonDocument::fromJson(file.readAll());
  if (!doc.isObject()) return list;
  const QJsonArray paths = doc.object().value("paths").toArray();
  for (const QJsonValue &value : paths) {
    const QString path = value.toString();
    if (!path.isEmpty()) list.paths.append(path);
    if (list.paths.size() == 10) break;
  }
  return list;
}

void touchRecent(const QString &configDir, const QString &path) {
  QDir().mkpath(configDir);
  RecentList list = loadRecent(configDir);
  list.paths.removeAll(path);
  list.paths.prepend(path);
  while (list.paths.size() > 10) list.paths.removeLast();
  QJsonArray array;
  for (const QString &entry : list.paths) array.append(entry);
  QJsonObject object;
  object.insert("version", 1);
  object.insert("paths", array);
  QString error;
  writeJsonFile(recentPath(configDir), object, &error);
}

void removeRecent(const QString &configDir, const QString &path) {
  RecentList list = loadRecent(configDir);
  list.paths.removeAll(path);
  QJsonArray array;
  for (const QString &entry : list.paths) array.append(entry);
  QJsonObject object;
  object.insert("version", 1);
  object.insert("paths", array);
  QString error;
  writeJsonFile(recentPath(configDir), object, &error);
}

QByteArray readLibrary(const QString &configDir) {
  QFile file(libraryPath(configDir));
  if (!file.open(QIODevice::ReadOnly)) return QByteArray("{\"type\":\"excalidrawlib\",\"version\":2,\"libraryItems\":[]}\n");
  return file.readAll();
}

bool writeLibrary(const QString &configDir, const QByteArray &libraryJson, QString *error) {
  QDir().mkpath(configDir);
  return atomicWrite(libraryPath(configDir), libraryJson, error);
}

void migrateIfNeeded(const QString &newConfigDir, const QString &oldConfigDir) {
  QDir().mkpath(newConfigDir);
  if (QFileInfo::exists(markerPath(newConfigDir))) return;

  if (!QFileInfo::exists(recentPath(newConfigDir)) && QFileInfo::exists(recentPath(oldConfigDir))) {
    RecentList imported;
    QFile file(recentPath(oldConfigDir));
    if (file.open(QIODevice::ReadOnly)) {
      const QJsonDocument doc = QJsonDocument::fromJson(file.readAll());
      const QJsonArray paths = doc.object().value("paths").toArray();
      for (const QJsonValue &value : paths) {
        const QString path = value.toString();
        if (path.isEmpty() || !QFileInfo::exists(path)) continue;
        imported.paths.append(path);
        if (imported.paths.size() == 10) break;
      }
    }
    QJsonArray array;
    for (const QString &path : imported.paths) array.append(path);
    QJsonObject object;
    object.insert("version", 1);
    object.insert("paths", array);
    QString error;
    writeJsonFile(recentPath(newConfigDir), object, &error);
  }

  if (!QFileInfo::exists(libraryPath(newConfigDir)) && QFileInfo::exists(libraryPath(oldConfigDir))) {
    QFile::copy(libraryPath(oldConfigDir), libraryPath(newConfigDir));
  }

  QString error;
  atomicWrite(markerPath(newConfigDir), QByteArray("1\n"), &error);
}

}  // namespace exoff
```

- [ ] **Step 6: Run the C++ tests and confirm they pass**

Run:

```bash
cmake -S host -B host/build -DCMAKE_BUILD_TYPE=Debug
cmake --build host/build
ctest --test-dir host/build --output-on-failure
```

Expected: PASS for `test_scene_io`, `test_own_write`, `test_recent_migration`, and `test_path_confine`.

If `failedWriteLeavesPreviousBytes` is skipped because the process is root, re-run as a non-root user. The cloud environment user `ubuntu` is not root.

- [ ] **Step 7: Commit**

```bash
git add host/CMakeLists.txt host/src/scene_io.h host/src/scene_io.cpp host/src/recent_store.h host/src/recent_store.cpp tests/test_scene_io.cpp tests/test_own_write.cpp tests/test_recent_migration.cpp tests/test_path_confine.cpp tests/fixtures/scene-minimal.excalidraw tests/fixtures/scene-embedded-image.excalidraw tests/fixtures/scene-missing-asset.excalidraw tests/fixtures/scene-escape-asset.excalidraw tests/fixtures/scene-corrupt.excalidraw
git commit -m "feat: add atomic scene I/O, own-write hashing, and config migration"
```

---

### Task 3: Qt6 WebEngine host app

**Files:**
- Modify: `host/CMakeLists.txt`
- Create: `host/src/scheme_handler.h`
- Create: `host/src/scheme_handler.cpp`
- Create: `host/src/file_watch.h`
- Create: `host/src/file_watch.cpp`
- Create: `host/src/theme_apply.h`
- Create: `host/src/theme_apply.cpp`
- Create: `host/src/control_socket.h`
- Create: `host/src/control_socket.cpp`
- Create: `host/src/bridge.h`
- Create: `host/src/bridge.cpp`
- Create: `host/src/main.cpp`
- Create: `host/qml/HostWindow.qml`

**Interfaces:**
- Consumes: `readScene`, `writeScene`, `autosaveScene`, `atomicWrite`, `confinePath`, `sha256Hex`, `isOwnWrite`, `migrateIfNeeded`, `loadRecent`, `touchRecent`, `removeRecent`, `readLibrary`, `writeLibrary`, `defaultConfigDir`, `legacyConfigDir`
- Produces: binary `host/build/omarchy-excalidraw`; `ExoffBridge` slots and signals listed in Shared interfaces; `SchemeHandler::setAssetRoot(QString)`; `FileWatch::watchDocument(QString)`; `ThemeApply::loadFile(QString)`; `ControlSocket::listen(QString)`

- [ ] **Step 1: Extend CMake to build the host and keep the core tests**

Replace `host/CMakeLists.txt` with:

```cmake
cmake_minimum_required(VERSION 3.21)
project(omarchy-excalidraw LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_AUTOMOC ON)
set(CMAKE_AUTORCC ON)

find_package(Qt6 REQUIRED COMPONENTS Core Gui Qml Quick QuickControls2 Network Widgets Test)
find_package(Qt6 REQUIRED COMPONENTS WebEngineQuick WebChannel WebEngineCore)

set(EXOFF_CORE_SOURCES
  src/scene_io.cpp
  src/recent_store.cpp
)

add_library(exoff_core STATIC ${EXOFF_CORE_SOURCES})
target_include_directories(exoff_core PUBLIC src)
target_link_libraries(exoff_core PUBLIC Qt6::Core)

set(TEST_FIXTURE_DIR "${CMAKE_SOURCE_DIR}/../tests/fixtures")

function(exoff_add_test name)
  add_executable(${name} ../tests/${name}.cpp)
  target_link_libraries(${name} PRIVATE exoff_core Qt6::Test)
  target_compile_definitions(${name} PRIVATE TEST_FIXTURE_DIR="${TEST_FIXTURE_DIR}")
  add_test(NAME ${name} COMMAND ${name})
endfunction()

enable_testing()
exoff_add_test(test_scene_io)
exoff_add_test(test_own_write)
exoff_add_test(test_recent_migration)
exoff_add_test(test_path_confine)

qt_add_executable(omarchy-excalidraw
  src/main.cpp
  src/scheme_handler.cpp
  src/bridge.cpp
  src/file_watch.cpp
  src/theme_apply.cpp
  src/control_socket.cpp
)
target_include_directories(omarchy-excalidraw PRIVATE src)
target_link_libraries(omarchy-excalidraw PRIVATE
  exoff_core
  Qt6::Core
  Qt6::Gui
  Qt6::Qml
  Qt6::Quick
  Qt6::QuickControls2
  Qt6::Network
  Qt6::Widgets
  Qt6::WebEngineQuick
  Qt6::WebChannel
  Qt6::WebEngineCore
)
target_compile_definitions(omarchy-excalidraw PRIVATE
  EXOFF_QML_DIR="${CMAKE_CURRENT_SOURCE_DIR}/qml"
  EXOFF_FRONTEND_DIST="${CMAKE_SOURCE_DIR}/../frontend/dist"
)
```

- [ ] **Step 2: Write scheme, watch, theme, and socket headers plus implementations**

Create `host/src/scheme_handler.h`:

```cpp
#pragma once

#include <QWebEngineUrlSchemeHandler>

class SchemeHandler : public QWebEngineUrlSchemeHandler {
  Q_OBJECT
public:
  explicit SchemeHandler(QObject *parent = nullptr);
  void setAppRoot(const QString &appRoot);
  void setAssetRoot(const QString &assetRoot);
  void requestStarted(QWebEngineUrlRequestJob *job) override;

private:
  QString appRoot_;
  QString assetRoot_;
};
```

Create `host/src/scheme_handler.cpp`:

```cpp
#include "scheme_handler.h"
#include "scene_io.h"

#include <QBuffer>
#include <QFile>
#include <QFileInfo>
#include <QMimeDatabase>
#include <QUrl>
#include <QWebEngineUrlRequestJob>

SchemeHandler::SchemeHandler(QObject *parent) : QWebEngineUrlSchemeHandler(parent) {}

void SchemeHandler::setAppRoot(const QString &appRoot) { appRoot_ = appRoot; }
void SchemeHandler::setAssetRoot(const QString &assetRoot) { assetRoot_ = assetRoot; }

void SchemeHandler::requestStarted(QWebEngineUrlRequestJob *job) {
  const QUrl url = job->requestUrl();
  const QString host = url.host();
  QString relative = QUrl::fromPercentEncoding(url.path().toUtf8());
  if (relative.startsWith('/')) relative = relative.mid(1);
  if (relative.isEmpty() && host == "app") relative = "index.html";

  QString root;
  if (host == "app") root = appRoot_;
  else if (host == "asset") root = assetRoot_;
  else {
    job->fail(QWebEngineUrlRequestJob::UrlNotFound);
    return;
  }
  if (root.isEmpty()) {
    job->fail(QWebEngineUrlRequestJob::UrlNotFound);
    return;
  }

  QString resolved;
  QString error;
  if (!exoff::confinePath(root, relative, &resolved, &error)) {
    job->fail(QWebEngineUrlRequestJob::RequestDenied);
    return;
  }
  QFile *file = new QFile(resolved);
  if (!file->open(QIODevice::ReadOnly)) {
    delete file;
    job->fail(QWebEngineUrlRequestJob::UrlNotFound);
    return;
  }
  const QMimeDatabase mimeDb;
  const QByteArray mime = mimeDb.mimeTypeForFile(resolved).name().toUtf8();
  job->reply(mime, file);
}
```

Create `host/src/file_watch.h`:

```cpp
#pragma once

#include <QFileSystemWatcher>
#include <QObject>
#include <QTimer>

class FileWatch : public QObject {
  Q_OBJECT
public:
  explicit FileWatch(QObject *parent = nullptr);
  void watchDocument(const QString &path);
  void clear();
  QString documentPath() const { return documentPath_; }

signals:
  void fileChanged(const QString &path, const QString &sha256);
  void assetChanged(const QString &path);

private:
  void reattach();
  void onFsEvent(const QString &path);
  void decide();

  QFileSystemWatcher watcher_;
  QTimer coalesce_;
  QString documentPath_;
  QString lastWrittenSha256_;
  QString pendingPath_;

public:
  void setLastWrittenSha256(const QString &sha256) { lastWrittenSha256_ = sha256; }
  QString lastWrittenSha256() const { return lastWrittenSha256_; }
};
```

Create `host/src/file_watch.cpp`:

```cpp
#include "file_watch.h"
#include "scene_io.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>

FileWatch::FileWatch(QObject *parent) : QObject(parent) {
  coalesce_.setSingleShot(true);
  coalesce_.setInterval(150);
  connect(&watcher_, &QFileSystemWatcher::fileChanged, this, &FileWatch::onFsEvent);
  connect(&watcher_, &QFileSystemWatcher::directoryChanged, this, &FileWatch::onFsEvent);
  connect(&coalesce_, &QTimer::timeout, this, &FileWatch::decide);
}

void FileWatch::clear() {
  if (!watcher_.files().isEmpty()) watcher_.removePaths(watcher_.files());
  if (!watcher_.directories().isEmpty()) watcher_.removePaths(watcher_.directories());
  documentPath_.clear();
  lastWrittenSha256_.clear();
  pendingPath_.clear();
}

void FileWatch::watchDocument(const QString &path) {
  clear();
  documentPath_ = QFileInfo(path).absoluteFilePath();
  reattach();
}

void FileWatch::reattach() {
  if (documentPath_.isEmpty()) return;
  const QFileInfo info(documentPath_);
  if (info.exists() && !watcher_.files().contains(documentPath_)) watcher_.addPath(documentPath_);
  const QString parent = info.absolutePath();
  if (QFileInfo::exists(parent) && !watcher_.directories().contains(parent)) watcher_.addPath(parent);
  const QString assets = parent + "/assets";
  if (QFileInfo::exists(assets) && !watcher_.directories().contains(assets)) watcher_.addPath(assets);
}

void FileWatch::onFsEvent(const QString &path) {
  pendingPath_ = path;
  reattach();
  coalesce_.start();
}

void FileWatch::decide() {
  if (documentPath_.isEmpty()) return;
  reattach();
  const QString assets = QFileInfo(documentPath_).absolutePath() + "/assets";
  if (pendingPath_ == assets || pendingPath_.startsWith(assets + "/")) {
    emit assetChanged(pendingPath_);
  }
  QFile file(documentPath_);
  if (!file.open(QIODevice::ReadOnly)) return;
  const QByteArray bytes = file.readAll();
  const QString hash = exoff::sha256Hex(bytes);
  if (exoff::isOwnWrite(bytes, lastWrittenSha256_)) return;
  emit fileChanged(documentPath_, hash);
}
```

Create `host/src/theme_apply.h`:

```cpp
#pragma once

#include <QObject>
#include <QString>

class ThemeApply : public QObject {
  Q_OBJECT
  Q_PROPERTY(QString themeJson READ themeJson NOTIFY themeJsonChanged)
public:
  explicit ThemeApply(QObject *parent = nullptr);
  QString themeJson() const { return themeJson_; }
  QString path() const { return path_; }
  bool loadFile(const QString &path);

signals:
  void themeJsonChanged();

private:
  QString themeJson_;
  QString path_;
};
```

Create `host/src/theme_apply.cpp`:

```cpp
#include "theme_apply.h"

#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>

ThemeApply::ThemeApply(QObject *parent) : QObject(parent) {
  themeJson_ = QStringLiteral(
      "{\"mode\":\"dark\",\"excalidrawTheme\":\"dark\",\"background\":\"#1a1b26\","
      "\"dark_background\":\"#13141c\",\"darker_background\":\"#0e0e14\","
      "\"foreground\":\"#a9b1d6\",\"accent\":\"#7aa2f7\",\"selection\":\"#292e42\",\"muted\":\"#414868\"}");
}

bool ThemeApply::loadFile(const QString &path) {
  path_ = path;
  QFile file(path);
  if (!file.open(QIODevice::ReadOnly)) return false;
  const QByteArray bytes = file.readAll();
  const QJsonDocument doc = QJsonDocument::fromJson(bytes);
  if (!doc.isObject()) return false;
  themeJson_ = QString::fromUtf8(QJsonDocument(doc.object()).toJson(QJsonDocument::Compact));
  emit themeJsonChanged();
  return true;
}
```

Create `host/src/control_socket.h`:

```cpp
#pragma once

#include <QJsonObject>
#include <QLocalServer>
#include <QLocalSocket>
#include <QObject>

class ControlSocket : public QObject {
  Q_OBJECT
public:
  explicit ControlSocket(QObject *parent = nullptr);
  bool listen(const QString &path);
  void sendEvent(const QJsonObject &event);

signals:
  void commandReceived(const QJsonObject &command);

private:
  void onNewConnection();
  void onReadyRead();

  QLocalServer server_;
  QLocalSocket *client_ = nullptr;
  QByteArray buffer_;
  QString path_;
};
```

Create `host/src/control_socket.cpp`:

```cpp
#include "control_socket.h"

#include <QFile>
#include <QFileDevice>
#include <QJsonDocument>
#include <QJsonObject>

ControlSocket::ControlSocket(QObject *parent) : QObject(parent) {
  connect(&server_, &QLocalServer::newConnection, this, &ControlSocket::onNewConnection);
}

bool ControlSocket::listen(const QString &path) {
  path_ = path;
  QFile::remove(path);
  server_.setSocketOptions(QLocalServer::UserAccessOption);
  if (!server_.listen(path)) return false;
  return QFile::setPermissions(path, QFileDevice::ReadOwner | QFileDevice::WriteOwner);
}

void ControlSocket::onNewConnection() {
  if (client_) {
    client_->disconnectFromServer();
    client_->deleteLater();
  }
  client_ = server_.nextPendingConnection();
  buffer_.clear();
  connect(client_, &QLocalSocket::readyRead, this, &ControlSocket::onReadyRead);
}

void ControlSocket::onReadyRead() {
  if (!client_) return;
  buffer_.append(client_->readAll());
  while (true) {
    const int nl = buffer_.indexOf('\n');
    if (nl < 0) break;
    const QByteArray line = buffer_.left(nl);
    buffer_.remove(0, nl + 1);
    const QJsonDocument doc = QJsonDocument::fromJson(line);
    if (doc.isObject()) emit commandReceived(doc.object());
  }
}

void ControlSocket::sendEvent(const QJsonObject &event) {
  if (!client_ || client_->state() != QLocalSocket::ConnectedState) return;
  QByteArray line = QJsonDocument(event).toJson(QJsonDocument::Compact);
  line.append('\n');
  client_->write(line);
  client_->flush();
}
```

- [ ] **Step 3: Implement `ExoffBridge`**

Create `host/src/bridge.h`:

```cpp
#pragma once

#include "control_socket.h"
#include "file_watch.h"
#include "scheme_handler.h"
#include "theme_apply.h"

#include <QObject>
#include <QWidget>

class ExoffBridge : public QObject {
  Q_OBJECT
public:
  ExoffBridge(SchemeHandler *scheme, FileWatch *watch, ThemeApply *theme, ControlSocket *socket, QObject *parent = nullptr);

  Q_INVOKABLE QString readScene(const QString &path);
  Q_INVOKABLE QString writeScene(const QString &path, const QString &sceneJson);
  Q_INVOKABLE QString autosaveScene(const QString &path, const QString &sceneJson);
  Q_INVOKABLE QString pickOpen();
  Q_INVOKABLE QString pickSave(const QString &suggestedPath);
  Q_INVOKABLE QString pickExport(const QString &suggestedPath, const QString &format);
  Q_INVOKABLE QString writeExport(const QString &path, const QString &base64, const QString &format);
  Q_INVOKABLE QString confirmUnsaved(const QString &filename);
  Q_INVOKABLE QString listRecent();
  Q_INVOKABLE QString touchRecent(const QString &path);
  Q_INVOKABLE QString removeRecent(const QString &path);
  Q_INVOKABLE QString readLibrary();
  Q_INVOKABLE QString writeLibrary(const QString &libraryJson);
  Q_INVOKABLE QString setWindowTitle(const QString &title);
  Q_INVOKABLE QString log(const QString &level, const QString &message);
  Q_INVOKABLE QString closeWindow();
  Q_INVOKABLE QString ready();
  Q_INVOKABLE QString diskSha256(const QString &path);
  Q_INVOKABLE QString setDocumentPath(const QString &path);
  Q_INVOKABLE QString beginUntitled();

  void setLaunch(const QString &filePath, bool startNew);
  QString launchFile() const { return launchFile_; }
  bool launchNew() const { return launchNew_; }
  QString currentPath() const { return currentPath_; }
  QString currentKind() const;

signals:
  void themeChanged(const QString &themeJson);
  void fileChanged(const QString &payloadJson);
  void assetChanged(const QString &payloadJson);
  void controlCommand(const QString &payloadJson);
  void titleChanged(const QString &title);
  void closeRequested();
  void focusRequested();

public slots:
  void handleControlCommand(const QJsonObject &command);
  void emitReady();
  void reloadTheme();

private:
  QString jsonOk(const QJsonObject &object) const;
  QString jsonError(const QString &error) const;
  void applyDocumentPath(const QString &path);

  SchemeHandler *scheme_;
  FileWatch *watch_;
  ThemeApply *theme_;
  ControlSocket *socket_;
  QString launchFile_;
  bool launchNew_ = false;
  QString currentPath_;
  bool frontendReady_ = false;
};
```

Create `host/src/bridge.cpp`:

```cpp
#include "bridge.h"
#include "recent_store.h"
#include "scene_io.h"

#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QFileDialog>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QJsonValue>
#include <QMessageBox>
#include <QTextStream>

ExoffBridge::ExoffBridge(SchemeHandler *scheme, FileWatch *watch, ThemeApply *theme, ControlSocket *socket, QObject *parent)
    : QObject(parent), scheme_(scheme), watch_(watch), theme_(theme), socket_(socket) {
  connect(theme_, &ThemeApply::themeJsonChanged, this, [this]() { emit themeChanged(theme_->themeJson()); });
  connect(watch_, &FileWatch::fileChanged, this, [this](const QString &path, const QString &sha256) {
    QJsonObject payload;
    payload.insert("path", path);
    payload.insert("sha256", sha256);
    emit fileChanged(QString::fromUtf8(QJsonDocument(payload).toJson(QJsonDocument::Compact)));
  });
  connect(watch_, &FileWatch::assetChanged, this, [this](const QString &path) {
    QJsonObject payload;
    payload.insert("path", path);
    emit assetChanged(QString::fromUtf8(QJsonDocument(payload).toJson(QJsonDocument::Compact)));
  });
  connect(socket_, &ControlSocket::commandReceived, this, &ExoffBridge::handleControlCommand);
}

QString ExoffBridge::jsonOk(const QJsonObject &object) const {
  QJsonObject out = object;
  out.insert("ok", true);
  return QString::fromUtf8(QJsonDocument(out).toJson(QJsonDocument::Compact));
}

QString ExoffBridge::jsonError(const QString &error) const {
  QJsonObject out;
  out.insert("ok", false);
  out.insert("error", error);
  return QString::fromUtf8(QJsonDocument(out).toJson(QJsonDocument::Compact));
}

void ExoffBridge::setLaunch(const QString &filePath, bool startNew) {
  launchFile_ = filePath;
  launchNew_ = startNew;
}

QString ExoffBridge::currentKind() const {
  if (!currentPath_.isEmpty()) return "file";
  if (launchNew_) return "untitled";
  return "start";
}

void ExoffBridge::applyDocumentPath(const QString &path) {
  currentPath_ = path;
  if (path.isEmpty()) {
    watch_->clear();
    scheme_->setAssetRoot(QString());
  } else {
    watch_->watchDocument(path);
    scheme_->setAssetRoot(QFileInfo(path).absolutePath() + "/assets");
  }
  QJsonObject event;
  event.insert("event", "pathChanged");
  event.insert("kind", currentKind());
  if (path.isEmpty()) event.insert("path", QJsonValue::Null);
  else event.insert("path", path);
  socket_->sendEvent(event);
}

QString ExoffBridge::readScene(const QString &path) {
  const auto result = exoff::readScene(path);
  if (!result.ok) return jsonError(result.error);
  applyDocumentPath(QFileInfo(path).canonicalFilePath().isEmpty() ? QFileInfo(path).absoluteFilePath() : QFileInfo(path).canonicalFilePath());
  watch_->setLastWrittenSha256(result.sha256);
  exoff::touchRecent(exoff::defaultConfigDir(), currentPath_);
  return QString::fromUtf8(result.payloadJson);
}

QString ExoffBridge::writeScene(const QString &path, const QString &sceneJson) {
  const auto result = exoff::writeScene(path, sceneJson.toUtf8());
  if (!result.ok) return jsonError(result.error);
  applyDocumentPath(QFileInfo(path).canonicalFilePath().isEmpty() ? QFileInfo(path).absoluteFilePath() : QFileInfo(path).canonicalFilePath());
  watch_->setLastWrittenSha256(result.sha256);
  exoff::touchRecent(exoff::defaultConfigDir(), currentPath_);
  QJsonObject out;
  out.insert("sha256", result.sha256);
  return jsonOk(out);
}

QString ExoffBridge::autosaveScene(const QString &path, const QString &sceneJson) {
  const auto result = exoff::autosaveScene(path, sceneJson.toUtf8(), watch_->lastWrittenSha256());
  if (result.conflict) {
    QJsonObject payload;
    payload.insert("path", path);
    payload.insert("sha256", result.sha256);
    emit fileChanged(QString::fromUtf8(QJsonDocument(payload).toJson(QJsonDocument::Compact)));
    QJsonObject out;
    out.insert("ok", false);
    out.insert("conflict", true);
    out.insert("error", result.error);
    out.insert("sha256", result.sha256);
    return QString::fromUtf8(QJsonDocument(out).toJson(QJsonDocument::Compact));
  }
  if (!result.ok) return jsonError(result.error);
  watch_->setLastWrittenSha256(result.sha256);
  QJsonObject out;
  out.insert("sha256", result.sha256);
  return jsonOk(out);
}

QString ExoffBridge::pickOpen() {
  const QString path = QFileDialog::getOpenFileName(nullptr, "Open drawing", QDir::homePath(), "Excalidraw (*.excalidraw)");
  if (path.isEmpty()) {
    QJsonObject out;
    out.insert("cancelled", true);
    return jsonOk(out);
  }
  QJsonObject out;
  out.insert("path", path);
  out.insert("cancelled", false);
  return jsonOk(out);
}

QString ExoffBridge::pickSave(const QString &suggestedPath) {
  const QString path = QFileDialog::getSaveFileName(nullptr, "Save drawing", suggestedPath, "Excalidraw (*.excalidraw)");
  if (path.isEmpty()) {
    QJsonObject out;
    out.insert("cancelled", true);
    return jsonOk(out);
  }
  QJsonObject out;
  out.insert("path", path);
  out.insert("cancelled", false);
  return jsonOk(out);
}

QString ExoffBridge::pickExport(const QString &suggestedPath, const QString &format) {
  const QString filter = format == "svg" ? "SVG (*.svg)" : "PNG (*.png)";
  const QString path = QFileDialog::getSaveFileName(nullptr, "Export", suggestedPath, filter);
  if (path.isEmpty()) {
    QJsonObject out;
    out.insert("cancelled", true);
    return jsonOk(out);
  }
  QJsonObject out;
  out.insert("path", path);
  out.insert("cancelled", false);
  return jsonOk(out);
}

QString ExoffBridge::writeExport(const QString &path, const QString &base64, const QString &) {
  QString error;
  if (!exoff::atomicWrite(path, QByteArray::fromBase64(base64.toLatin1()), &error)) return jsonError(error);
  return jsonOk({});
}

QString ExoffBridge::confirmUnsaved(const QString &filename) {
  QMessageBox box;
  box.setWindowTitle("Unsaved drawing");
  box.setText(QString("Save changes to %1?").arg(filename.isEmpty() ? "Untitled" : filename));
  box.setStandardButtons(QMessageBox::Save | QMessageBox::Discard | QMessageBox::Cancel);
  box.setDefaultButton(QMessageBox::Save);
  const auto choice = box.exec();
  QJsonObject out;
  if (choice == QMessageBox::Save) out.insert("choice", "save");
  else if (choice == QMessageBox::Discard) out.insert("choice", "discard");
  else out.insert("choice", "cancel");
  return jsonOk(out);
}

QString ExoffBridge::listRecent() {
  const auto recent = exoff::loadRecent(exoff::defaultConfigDir());
  QJsonArray paths;
  for (const QString &path : recent.paths) paths.append(path);
  QJsonObject out;
  out.insert("paths", paths);
  return jsonOk(out);
}

QString ExoffBridge::touchRecent(const QString &path) {
  exoff::touchRecent(exoff::defaultConfigDir(), path);
  return jsonOk({});
}

QString ExoffBridge::removeRecent(const QString &path) {
  exoff::removeRecent(exoff::defaultConfigDir(), path);
  return jsonOk({});
}

QString ExoffBridge::readLibrary() {
  QJsonObject out;
  out.insert("libraryJson", QString::fromUtf8(exoff::readLibrary(exoff::defaultConfigDir())));
  return jsonOk(out);
}

QString ExoffBridge::writeLibrary(const QString &libraryJson) {
  QString error;
  if (!exoff::writeLibrary(exoff::defaultConfigDir(), libraryJson.toUtf8(), &error)) return jsonError(error);
  return jsonOk({});
}

QString ExoffBridge::setWindowTitle(const QString &title) {
  emit titleChanged(title);
  return jsonOk({});
}

QString ExoffBridge::log(const QString &level, const QString &message) {
  QTextStream err(stderr);
  err << level << ": " << message << '\n';
  return jsonOk({});
}

QString ExoffBridge::closeWindow() {
  emit closeRequested();
  return jsonOk({});
}

QString ExoffBridge::ready() {
  frontendReady_ = true;
  emitReady();
  emit themeChanged(theme_->themeJson());
  return jsonOk({});
}

QString ExoffBridge::diskSha256(const QString &path) {
  QFile file(path);
  if (!file.open(QIODevice::ReadOnly)) return jsonError(file.errorString());
  QJsonObject out;
  out.insert("sha256", exoff::sha256Hex(file.readAll()));
  return jsonOk(out);
}

QString ExoffBridge::setDocumentPath(const QString &path) {
  if (path.isEmpty()) {
    launchNew_ = false;
    applyDocumentPath(QString());
    return jsonOk({});
  }
  const QString canonical = QFileInfo(path).canonicalFilePath();
  applyDocumentPath(canonical.isEmpty() ? QFileInfo(path).absoluteFilePath() : canonical);
  return jsonOk({});
}

QString ExoffBridge::beginUntitled() {
  launchNew_ = true;
  applyDocumentPath(QString());
  return jsonOk({});
}

void ExoffBridge::handleControlCommand(const QJsonObject &command) {
  const QString cmd = command.value("cmd").toString();
  if (cmd == "focus") {
    emit focusRequested();
    return;
  }
  if (cmd == "theme") {
    reloadTheme();
    return;
  }
  if (cmd == "close") {
    emit closeRequested();
    return;
  }
  emit controlCommand(QString::fromUtf8(QJsonDocument(command).toJson(QJsonDocument::Compact)));
}

void ExoffBridge::emitReady() {
  QJsonObject event;
  event.insert("event", "ready");
  event.insert("pid", QCoreApplication::applicationPid());
  event.insert("kind", currentKind());
  if (currentPath_.isEmpty()) event.insert("path", QJsonValue::Null);
  else event.insert("path", currentPath_);
  socket_->sendEvent(event);
}

void ExoffBridge::reloadTheme() {
  theme_->loadFile(theme_->path());
}
```

- [ ] **Step 4: Write `main.cpp` and `HostWindow.qml`**

Create `host/src/main.cpp`:

```cpp
#include "bridge.h"
#include "control_socket.h"
#include "file_watch.h"
#include "recent_store.h"
#include "scheme_handler.h"
#include "theme_apply.h"

#include <QCommandLineParser>
#include <QCoreApplication>
#include <QDir>
#include <QFileInfo>
#include <QGuiApplication>
#include <QJsonObject>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <QQuickWebEngineProfile>
#include <QTextStream>
#include <QWebEngineUrlScheme>
#include <QtWebEngineQuick/qtwebenginequickglobal.h>

static void registerExoffScheme() {
  QWebEngineUrlScheme scheme("exoff");
  scheme.setSyntax(QWebEngineUrlScheme::Syntax::Host);
  scheme.setFlags(QWebEngineUrlScheme::SecureScheme | QWebEngineUrlScheme::LocalScheme |
                  QWebEngineUrlScheme::CorsEnabled);
  QWebEngineUrlScheme::registerScheme(scheme);
}

int main(int argc, char *argv[]) {
  registerExoffScheme();
  QtWebEngineQuick::initialize();

  QGuiApplication app(argc, argv);
  QCoreApplication::setApplicationName("omarchy-excalidraw");
  QGuiApplication::setDesktopFileName("omarchy-excalidraw");

  QCommandLineParser parser;
  parser.addHelpOption();
  QCommandLineOption fileOpt("file", "Open an existing .excalidraw file", "absolute-path");
  QCommandLineOption newOpt("new", "Open a blank untitled canvas");
  QCommandLineOption socketOpt("control-socket", "Unix socket path", "path");
  QCommandLineOption themeOpt("theme-file", "Resolved theme JSON path", "path");
  QCommandLineOption selfTestOpt("self-test", "Initialize WebEngine and exit");
  parser.addOption(fileOpt);
  parser.addOption(newOpt);
  parser.addOption(socketOpt);
  parser.addOption(themeOpt);
  parser.addOption(selfTestOpt);
  parser.process(app);

  QTextStream err(stderr);
  if (parser.isSet(selfTestOpt)) return 0;

  if (!parser.isSet(socketOpt) || !parser.isSet(themeOpt)) {
    err << "omarchy-excalidraw requires --control-socket and --theme-file\n";
    return 2;
  }
  if (parser.isSet(fileOpt) && parser.isSet(newOpt)) {
    err << "use either --file or --new\n";
    return 2;
  }

  QString filePath = parser.value(fileOpt);
  if (!filePath.isEmpty()) {
    const QFileInfo info(filePath);
    if (!info.isAbsolute() || !info.exists() || !info.isReadable()) {
      err << "cannot read drawing: " << filePath << '\n';
      return 1;
    }
    const QString canonical = info.canonicalFilePath();
    if (!canonical.isEmpty()) filePath = canonical;
  }

  exoff::migrateIfNeeded(exoff::defaultConfigDir(), exoff::legacyConfigDir());

  SchemeHandler scheme;
  const QString frontendDist = QFileInfo(QCoreApplication::applicationDirPath() + "/../../frontend/dist").absoluteFilePath();
  scheme.setAppRoot(QDir(frontendDist).exists() ? frontendDist : QString(EXOFF_FRONTEND_DIST));
  QQuickWebEngineProfile::defaultProfile()->installUrlSchemeHandler("exoff", &scheme);

  FileWatch watch;
  ThemeApply theme;
  theme.loadFile(parser.value(themeOpt));
  ControlSocket socket;
  if (!socket.listen(parser.value(socketOpt))) {
    err << "cannot listen on control socket\n";
    return 1;
  }

  ExoffBridge bridge(&scheme, &watch, &theme, &socket);
  bridge.setLaunch(filePath, parser.isSet(newOpt));

  QQmlApplicationEngine engine;
  engine.rootContext()->setContextProperty("exoffBridge", &bridge);
  engine.rootContext()->setContextProperty("exoffScheme", &scheme);
  engine.rootContext()->setContextProperty("launchFile", filePath);
  engine.rootContext()->setContextProperty("launchNew", parser.isSet(newOpt));
  const QString qmlPath = QFileInfo(QString(EXOFF_QML_DIR) + "/HostWindow.qml").absoluteFilePath();
  engine.load(QUrl::fromLocalFile(qmlPath));
  if (engine.rootObjects().isEmpty()) {
    err << "failed to load HostWindow.qml\n";
    return 1;
  }

  QObject::connect(&bridge, &ExoffBridge::closeRequested, &app, &QGuiApplication::quit);
  const int rc = app.exec();
  QJsonObject closed;
  closed.insert("event", "closed");
  closed.insert("pid", QCoreApplication::applicationPid());
  socket.sendEvent(closed);
  return rc;
}
```

Create `host/qml/HostWindow.qml`:

```qml
import QtQuick
import QtQuick.Controls
import QtWebEngine
import QtWebChannel

ApplicationWindow {
    id: window
    width: 1280
    height: 800
    visible: true
    title: "Excalidraw"
    color: "#0e0e14"

    WebChannel {
        id: channel
    }

    WebEngineView {
        id: view
        anchors.fill: parent
        webChannel: channel
        url: "exoff://app/index.html"
        onLoadingChanged: function(loadRequest) {
            if (loadRequest.status === WebEngineView.LoadSucceededStatus) {
                view.runJavaScript("window.__EXOFF_LAUNCH__ = " + JSON.stringify({ file: launchFile, isNew: launchNew }) + ";")
            }
        }
    }

    Connections {
        target: exoffBridge
        function onTitleChanged(title) { window.title = title }
        function onFocusRequested() {
            window.raise()
            window.requestActivate()
        }
        function onCloseRequested() { Qt.quit() }
    }

    Component.onCompleted: {
        channel.registerObject("exoffBridge", exoffBridge)
    }
}
```

A readable file whose JSON is corrupt must not exit the host. `main.cpp` only checks existence and readability. `readScene` returns `{ok:false}` and the frontend stays on the start screen. The host reports the canonical file path in the `ready` event.

- [ ] **Step 5: Build the host and run the smoke checks**

The frontend is not built yet. Create a temporary `frontend/dist/index.html` so the host can start during this task, then delete it before the Task 3 commit. The smoke test only needs the binary to initialize.

```bash
mkdir -p frontend/dist
printf '%s\n' '<!doctype html><title>exoff smoke</title><p>ok</p>' > frontend/dist/index.html
printf '%s\n' '{"mode":"dark","excalidrawTheme":"dark","background":"#1a1b26","dark_background":"#13141c","darker_background":"#0e0e14","foreground":"#a9b1d6","accent":"#7aa2f7","selection":"#292e42","muted":"#414868"}' > /tmp/exoff-theme.json
cmake -S host -B host/build -DCMAKE_BUILD_TYPE=Debug
cmake --build host/build
ctest --test-dir host/build --output-on-failure
host/build/omarchy-excalidraw --self-test
echo "self-test exit=$?"
QT_QPA_PLATFORM=offscreen host/build/omarchy-excalidraw --control-socket /tmp/exoff-smoke.sock --theme-file /tmp/exoff-theme.json &
sleep 1
kill $! || true
stat -c '%a' /tmp/exoff-smoke.sock || true
rm -f frontend/dist/index.html
```

Expected:
- CTest still passes.
- `--self-test` prints nothing and exits 0.
- Missing `--control-socket` exits 2.
- `--file /no/such.excalidraw --control-socket ... --theme-file ...` exits 1 and writes `cannot read drawing` to stderr.
- The offscreen launch stays up for one second without SIGABRT. If the socket file exists, `stat` prints `600`. If the cloud VM has no GPU, `QT_QPA_PLATFORM=offscreen` is required. If WebEngine refuses offscreen, record that the binary built and `--self-test` passed, and leave the window smoke for the T490 checklist in Task 6.

Also run:

```bash
host/build/omarchy-excalidraw --theme-file /tmp/exoff-theme.json; echo exit=$?
```

Expected: `omarchy-excalidraw requires --control-socket and --theme-file` and `exit=2`.

- [ ] **Step 6: Commit**

Do not commit the temporary `frontend/dist/index.html`.

```bash
git add host/CMakeLists.txt host/src host/qml/HostWindow.qml
git commit -m "feat: add out-of-process Qt6 WebEngine host"
```

---

### Task 4: React 19 frontend with `exoffBridge`

**Files:**
- Create: `frontend/package.json`
- Create: `frontend/tsconfig.json`
- Create: `frontend/tsconfig.app.json`
- Create: `frontend/tsconfig.node.json`
- Create: `frontend/vite.config.ts`
- Create: `frontend/index.html`
- Create: `frontend/src/main.tsx`
- Create: `frontend/src/index.css`
- Create: `frontend/src/vite-env.d.ts`
- Create: `frontend/src/bridge/exoff-bridge.ts`
- Create: `frontend/src/bridge/exoff-bridge.test.ts`
- Create: `frontend/src/lib/reload-guard.ts`
- Create: `frontend/src/lib/reload-guard.test.ts`
- Create: `frontend/src/lib/scene-serialize.ts`
- Create: `frontend/src/lib/scene-serialize.test.ts`
- Create: `frontend/src/lib/theme.ts`
- Create: `frontend/src/lib/theme.test.ts`
- Create: `frontend/src/lib/autosave.ts`
- Create: `frontend/src/lib/autosave.test.ts`
- Create: `frontend/src/StartScreen.tsx`
- Create: `frontend/src/Header.tsx`
- Create: `frontend/src/ConflictPrompt.tsx`
- Create: `frontend/src/App.tsx`
- Create: `frontend/src/offline-export-download-hook.ts`
- Create: `frontend/pnpm-lock.yaml` (produced by `pnpm install`)

**Interfaces:**
- Consumes: `exoffBridge` slots and signals from Task 3; resolved theme JSON from Task 1
- Produces: `frontend/dist/` loaded from `exoff://app/index.html`; adapter functions `connectBridge`, `readScene`, `writeScene`, `autosaveScene`, `pickOpen`, `pickSave`, `pickExport`, `writeExport`, `confirmUnsaved`, `listRecent`, `touchRecent`, `removeRecent`, `readLibrary`, `writeLibrary`, `setWindowTitle`, `log`, `closeWindow`, `ready`, `setDocumentPath`, `beginUntitled`, `onThemeChanged`, `onFileChanged`, `onAssetChanged`, `onControlCommand`; `serializeScene(scene)`, `dirtySceneKey(scene)`

- [ ] **Step 1: Scaffold the frontend package and install latest compatible versions**

Create `frontend/package.json`:

```json
{
  "name": "excalidraw-offline-frontend",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "test": "vitest run",
    "preview": "vite preview"
  },
  "packageManager": "pnpm@10.17.1"
}
```

Create `frontend/tsconfig.json`:

```json
{
  "files": [],
  "references": [
    { "path": "./tsconfig.app.json" },
    { "path": "./tsconfig.node.json" }
  ]
}
```

Create `frontend/tsconfig.app.json`:

```json
{
  "compilerOptions": {
    "tsBuildInfoFile": "./node_modules/.tmp/tsconfig.app.tsbuildinfo",
    "target": "ES2022",
    "useDefineForClassFields": true,
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "skipLibCheck": true,
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "verbatimModuleSyntax": true,
    "moduleDetection": "force",
    "noEmit": true,
    "jsx": "react-jsx",
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "erasableSyntaxOnly": true,
    "noFallthroughCasesInSwitch": true,
    "noUncheckedSideEffectImports": true
  },
  "include": ["src"]
}
```

Create `frontend/tsconfig.node.json`:

```json
{
  "compilerOptions": {
    "tsBuildInfoFile": "./node_modules/.tmp/tsconfig.node.tsbuildinfo",
    "target": "ES2023",
    "lib": ["ES2023"],
    "module": "ESNext",
    "skipLibCheck": true,
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "verbatimModuleSyntax": true,
    "moduleDetection": "force",
    "noEmit": true,
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "erasableSyntaxOnly": true,
    "noFallthroughCasesInSwitch": true,
    "noUncheckedSideEffectImports": true
  },
  "include": ["vite.config.ts"]
}
```

Create `frontend/vite.config.ts`:

```typescript
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "./",
  build: {
    chunkSizeWarningLimit: 2000,
  },
  test: {
    environment: "node",
  },
});
```

Install the latest compatible packages and pin them in the lockfile:

```bash
cd frontend
pnpm add react@19 react-dom@19 @excalidraw/excalidraw
pnpm add -D typescript vite @vitejs/plugin-react @types/react @types/react-dom vitest
cd ..
```

Expected: `frontend/package.json` lists React 19, the installed `@excalidraw/excalidraw` version, and Vite. `frontend/pnpm-lock.yaml` exists. If the registry has a newer `@excalidraw/excalidraw` than `0.18.1`, keep the newer compatible release.

- [ ] **Step 2: Write the failing frontend unit tests**

Create `frontend/src/lib/reload-guard.test.ts`:

```typescript
import { describe, expect, it } from "vitest";
import { planReload } from "./reload-guard";

describe("planReload", () => {
  it("does nothing on the start screen", () => {
    expect(planReload({ mode: "start", path: null, dirty: false })).toEqual({ kind: "noop" });
  });

  it("reloads immediately when the canvas is clean", () => {
    expect(planReload({ mode: "canvas", path: "/tmp/a.excalidraw", dirty: false })).toEqual({ kind: "reload" });
  });

  it("asks for the conflict prompt when the canvas is dirty", () => {
    expect(planReload({ mode: "canvas", path: "/tmp/a.excalidraw", dirty: true })).toEqual({ kind: "prompt_conflict" });
  });
});
```

Create `frontend/src/lib/scene-serialize.test.ts`:

```typescript
import { describe, expect, it } from "vitest";
import { dirtySceneKey, serializeScene } from "./scene-serialize";

describe("serializeScene", () => {
  it("builds a dirty key that ignores theme, collaborators, and viewport", () => {
    const scene = {
      elements: [{ id: "a", isDeleted: false }],
      appState: { theme: "dark", collaborators: { x: 1 }, scrollX: 10, scrollY: 20, zoom: { value: 1 }, viewBackgroundColor: "#fff" },
      files: {},
    };
    const shifted = {
      ...scene,
      appState: { ...scene.appState, theme: "light", scrollX: 40, zoom: { value: 2 } },
    };
    expect(dirtySceneKey(scene)).toBe(dirtySceneKey(shifted));
  });

  it("strips collaborators and keeps file data URLs for the host write", () => {
    const json = serializeScene({
      elements: [{ id: "a", isDeleted: false }, { id: "b", isDeleted: true }],
      appState: { viewBackgroundColor: "#fff", collaborators: { x: 1 }, theme: "dark" },
      files: {
        img: { id: "img", mimeType: "image/png", dataURL: "data:image/png;base64,xx", created: 1 },
      },
    });
    const parsed = JSON.parse(json);
    expect(parsed.elements).toHaveLength(1);
    expect(parsed.appState.collaborators).toBeUndefined();
    expect(parsed.files.img.dataURL).toContain("data:image/png");
  });
});
```

Create `frontend/src/lib/theme.test.ts`:

```typescript
import { describe, expect, it } from "vitest";
import { cssVarsFromTheme, resolveExcalidrawTheme } from "./theme";

const theme = {
  mode: "dark" as const,
  excalidrawTheme: "dark" as const,
  background: "#1a1b26",
  dark_background: "#13141c",
  darker_background: "#0e0e14",
  foreground: "#a9b1d6",
  accent: "#7aa2f7",
  selection: "#292e42",
  muted: "#414868",
};

describe("theme mapping", () => {
  it("maps tokens to CSS custom properties", () => {
    expect(cssVarsFromTheme(theme)).toEqual({
      "--color-primary": "#7aa2f7",
      "--excalidraw-surface": "#13141c",
      "--excalidraw-canvas": "#1a1b26",
      "--excalidraw-text": "#a9b1d6",
      "--excalidraw-muted": "#414868",
      "--excalidraw-selection": "#292e42",
      "--excalidraw-header": "#13141c",
      "--excalidraw-backdrop": "#0e0e14",
    });
  });

  it("uses the preview override until a live theme push clears it", () => {
    expect(resolveExcalidrawTheme(theme, "light")).toBe("light");
    expect(resolveExcalidrawTheme(theme, null)).toBe("dark");
  });
});
```

Create `frontend/src/lib/autosave.test.ts`:

```typescript
import { describe, expect, it } from "vitest";
import { shouldAutosave } from "./autosave";

describe("shouldAutosave", () => {
  it("runs only for a dirty drawing that has a path", () => {
    expect(shouldAutosave({ path: "/tmp/a.excalidraw", dirty: true, dialogOpen: false, reloading: false, conflictOpen: false, conflictPaused: false })).toBe(true);
    expect(shouldAutosave({ path: null, dirty: true, dialogOpen: false, reloading: false, conflictOpen: false, conflictPaused: false })).toBe(false);
  });

  it("pauses while a dialog, reload, or unresolved conflict is active", () => {
    expect(shouldAutosave({ path: "/tmp/a.excalidraw", dirty: true, dialogOpen: true, reloading: false, conflictOpen: false, conflictPaused: false })).toBe(false);
    expect(shouldAutosave({ path: "/tmp/a.excalidraw", dirty: true, dialogOpen: false, reloading: true, conflictOpen: false, conflictPaused: false })).toBe(false);
    expect(shouldAutosave({ path: "/tmp/a.excalidraw", dirty: true, dialogOpen: false, reloading: false, conflictOpen: true, conflictPaused: false })).toBe(false);
    expect(shouldAutosave({ path: "/tmp/a.excalidraw", dirty: true, dialogOpen: false, reloading: false, conflictOpen: false, conflictPaused: true })).toBe(false);
  });
});
```

Create `frontend/src/bridge/exoff-bridge.test.ts`:

```typescript
import { describe, expect, it } from "vitest";
import { parseBridgeJson } from "./exoff-bridge";

describe("parseBridgeJson", () => {
  it("parses a successful slot payload", () => {
    expect(parseBridgeJson('{"ok":true,"path":"/tmp/a.excalidraw"}')).toEqual({
      ok: true,
      path: "/tmp/a.excalidraw",
    });
  });

  it("throws the host error string", () => {
    expect(() => parseBridgeJson('{"ok":false,"error":"corrupt"}')).toThrow("corrupt");
  });
});
```

- [ ] **Step 3: Run the frontend tests and confirm they fail**

Run:

```bash
cd frontend && pnpm test
```

Expected: FAIL because `reload-guard.ts`, `scene-serialize.ts`, `theme.ts`, `autosave.ts`, and `exoff-bridge.ts` do not exist.

- [ ] **Step 4: Implement the pure frontend modules and the bridge adapter**

Create `frontend/src/lib/reload-guard.ts`:

```typescript
export type ReloadPlan =
  | { kind: "noop" }
  | { kind: "reload" }
  | { kind: "prompt_conflict" };

export function planReload(input: {
  mode: "start" | "canvas";
  path: string | null;
  dirty: boolean;
}): ReloadPlan {
  if (input.mode !== "canvas") return { kind: "noop" };
  if (!input.path?.trim()) return { kind: "noop" };
  if (!input.dirty) return { kind: "reload" };
  return { kind: "prompt_conflict" };
}
```

Create `frontend/src/lib/scene-serialize.ts`:

```typescript
export interface SceneFile {
  id: string;
  mimeType: string;
  dataURL?: string;
  created?: number;
  lastRetrieved?: number;
}

export interface SceneInput {
  elements: ReadonlyArray<{ id?: string; isDeleted?: boolean } & Record<string, unknown>>;
  appState: Record<string, unknown>;
  files: Record<string, SceneFile | undefined>;
}

export function serializeScene(scene: SceneInput): string {
  const appState = { ...scene.appState };
  delete appState.collaborators;
  const files: Record<string, SceneFile> = {};
  for (const [id, file] of Object.entries(scene.files)) {
    if (!file) continue;
    files[id] = {
      id: file.id,
      mimeType: file.mimeType,
      dataURL: file.dataURL,
      created: file.created,
      lastRetrieved: file.lastRetrieved,
    };
  }
  return JSON.stringify({
    elements: scene.elements.filter((element) => !element.isDeleted),
    appState,
    files,
  });
}

export function dirtySceneKey(scene: SceneInput): string {
  const appState = { ...scene.appState };
  delete appState.collaborators;
  delete appState.theme;
  delete appState.scrollX;
  delete appState.scrollY;
  delete appState.zoom;
  return serializeScene({ ...scene, appState });
}
```

Create `frontend/src/lib/theme.ts`:

```typescript
export interface ResolvedTheme {
  mode: "dark" | "light";
  excalidrawTheme: "dark" | "light";
  background: string;
  dark_background: string;
  darker_background: string;
  foreground: string;
  accent: string;
  selection: string;
  muted: string;
}

export function cssVarsFromTheme(theme: ResolvedTheme): Record<string, string> {
  return {
    "--color-primary": theme.accent,
    "--excalidraw-surface": theme.dark_background,
    "--excalidraw-canvas": theme.background,
    "--excalidraw-text": theme.foreground,
    "--excalidraw-muted": theme.muted,
    "--excalidraw-selection": theme.selection,
    "--excalidraw-header": theme.dark_background,
    "--excalidraw-backdrop": theme.darker_background,
  };
}

export function resolveExcalidrawTheme(
  theme: ResolvedTheme,
  preview: "dark" | "light" | null,
): "dark" | "light" {
  if (preview === "light" || preview === "dark") return preview;
  return theme.mode === "light" ? "light" : "dark";
}

export function applyThemeToDocument(theme: ResolvedTheme): void {
  const vars = cssVarsFromTheme(theme);
  for (const [key, value] of Object.entries(vars)) {
    document.documentElement.style.setProperty(key, value);
  }
}
```

Create `frontend/src/lib/autosave.ts`:

```typescript
export const AUTOSAVE_MS = 1500;

export function shouldAutosave(input: {
  path: string | null;
  dirty: boolean;
  dialogOpen: boolean;
  reloading: boolean;
  conflictOpen: boolean;
  conflictPaused: boolean;
}): boolean {
  if (!input.path || !input.dirty) return false;
  if (input.dialogOpen || input.reloading || input.conflictOpen || input.conflictPaused) return false;
  return true;
}
```

Create `frontend/src/bridge/exoff-bridge.ts`:

```typescript
export interface BridgeResult {
  ok: boolean;
  error?: string;
  [key: string]: unknown;
}

interface QtSlot {
  (...args: Array<string | ((result: string) => void)>): void;
}

interface ExoffBridgeObject {
  readScene: QtSlot;
  writeScene: QtSlot;
  autosaveScene: QtSlot;
  pickOpen: QtSlot;
  pickSave: QtSlot;
  pickExport: QtSlot;
  writeExport: QtSlot;
  confirmUnsaved: QtSlot;
  listRecent: QtSlot;
  touchRecent: QtSlot;
  removeRecent: QtSlot;
  readLibrary: QtSlot;
  writeLibrary: QtSlot;
  setWindowTitle: QtSlot;
  log: QtSlot;
  closeWindow: QtSlot;
  ready: QtSlot;
  diskSha256: QtSlot;
  setDocumentPath: QtSlot;
  beginUntitled: QtSlot;
  themeChanged: { connect: (cb: (themeJson: string) => void) => void };
  fileChanged: { connect: (cb: (payloadJson: string) => void) => void };
  assetChanged: { connect: (cb: (payloadJson: string) => void) => void };
  controlCommand: { connect: (cb: (payloadJson: string) => void) => void };
}

declare global {
  interface Window {
    QWebChannel?: new (
      transport: unknown,
      callback: (channel: { objects: { exoffBridge: ExoffBridgeObject } }) => void,
    ) => void;
    qt?: { webChannelTransport: unknown };
    __EXOFF_LAUNCH__?: { file: string; isNew: boolean };
  }
}

let bridgeObject: ExoffBridgeObject | null = null;

export function parseBridgeJson<T extends BridgeResult>(raw: string): T {
  const parsed = JSON.parse(raw) as T;
  if (parsed.ok === false) {
    throw new Error(parsed.error ?? "bridge call failed");
  }
  return parsed;
}

function callSlot<T extends BridgeResult>(method: keyof ExoffBridgeObject, args: string[]): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!bridgeObject) {
      reject(new Error("exoffBridge is not connected"));
      return;
    }
    const slot = bridgeObject[method];
    if (typeof slot !== "function") {
      reject(new Error(`missing slot ${String(method)}`));
      return;
    }
    (slot as QtSlot)(...args, (result: string) => {
      try {
        resolve(parseBridgeJson<T>(result));
      } catch (error) {
        reject(error);
      }
    });
  });
}

export function connectBridge(): Promise<ExoffBridgeObject> {
  return new Promise((resolve, reject) => {
    const start = () => {
      if (!window.QWebChannel || !window.qt?.webChannelTransport) {
        reject(new Error("QWebChannel is unavailable"));
        return;
      }
      new window.QWebChannel(window.qt.webChannelTransport, (channel) => {
        bridgeObject = channel.objects.exoffBridge;
        resolve(bridgeObject);
      });
    };
    if (window.QWebChannel) {
      start();
      return;
    }
    const script = document.createElement("script");
    script.src = "qrc:///qtwebchannel/qwebchannel.js";
    script.onload = start;
    script.onerror = () => reject(new Error("failed to load qwebchannel.js"));
    document.head.appendChild(script);
  });
}

export function onThemeChanged(cb: (themeJson: string) => void): void {
  bridgeObject?.themeChanged.connect(cb);
}
export function onFileChanged(cb: (payloadJson: string) => void): void {
  bridgeObject?.fileChanged.connect(cb);
}
export function onAssetChanged(cb: (payloadJson: string) => void): void {
  bridgeObject?.assetChanged.connect(cb);
}
export function onControlCommand(cb: (payloadJson: string) => void): void {
  bridgeObject?.controlCommand.connect(cb);
}

export const readScene = (path: string) => callSlot("readScene", [path]);
export const writeScene = (path: string, sceneJson: string) => callSlot("writeScene", [path, sceneJson]);
export function autosaveScene(path: string, sceneJson: string): Promise<BridgeResult> {
  return new Promise((resolve, reject) => {
    if (!bridgeObject) {
      reject(new Error("exoffBridge is not connected"));
      return;
    }
    bridgeObject.autosaveScene(path, sceneJson, (result: string) => {
      resolve(JSON.parse(result) as BridgeResult);
    });
  });
}
export const pickOpen = () => callSlot("pickOpen", []);
export const pickSave = (suggestedPath: string) => callSlot("pickSave", [suggestedPath]);
export const pickExport = (suggestedPath: string, format: string) => callSlot("pickExport", [suggestedPath, format]);
export const writeExport = (path: string, base64: string, format: string) => callSlot("writeExport", [path, base64, format]);
export const confirmUnsaved = (filename: string) => callSlot<{ ok: true; choice: "save" | "discard" | "cancel" }>("confirmUnsaved", [filename]);
export const listRecent = () => callSlot<{ ok: true; paths: string[] }>("listRecent", []);
export const touchRecent = (path: string) => callSlot("touchRecent", [path]);
export const removeRecent = (path: string) => callSlot("removeRecent", [path]);
export const readLibrary = () => callSlot<{ ok: true; libraryJson: string }>("readLibrary", []);
export const writeLibrary = (libraryJson: string) => callSlot("writeLibrary", [libraryJson]);
export const setWindowTitle = (title: string) => callSlot("setWindowTitle", [title]);
export const log = (level: string, message: string) => callSlot("log", [level, message]);
export const closeWindow = () => callSlot("closeWindow", []);
export const ready = () => callSlot("ready", []);
export const setDocumentPath = (path: string) => callSlot("setDocumentPath", [path]);
export const beginUntitled = () => callSlot("beginUntitled", []);
```

- [ ] **Step 5: Run the frontend unit tests and confirm they pass**

Run:

```bash
cd frontend && pnpm test
```

Expected: PASS for reload-guard, scene-serialize, theme, autosave, and exoff-bridge tests.

- [ ] **Step 6: Implement the UI chrome, export hook, and App**

Create `frontend/index.html`:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Excalidraw</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

Create `frontend/src/vite-env.d.ts`:

```typescript
/// <reference types="vite/client" />
```

Create `frontend/src/index.css`:

```css
html, body, #root {
  margin: 0;
  width: 100%;
  height: 100%;
  background: var(--excalidraw-backdrop, #0e0e14);
  color: var(--excalidraw-text, #a9b1d6);
  font-family: system-ui, sans-serif;
}

.excalidraw {
  --color-primary: var(--color-primary);
}
```

Create `frontend/src/main.tsx`:

```tsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@excalidraw/excalidraw/index.css";
import App from "./App";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
```

Create `frontend/src/StartScreen.tsx`:

```tsx
import type { CSSProperties } from "react";

export interface StartScreenProps {
  recent: { path: string; label: string }[];
  status?: string;
  onNew: () => void;
  onOpen: () => void;
  onOpenRecent: (path: string) => void;
}

export function StartScreen(props: StartScreenProps) {
  return (
    <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--excalidraw-backdrop)" }}>
      <div style={{ display: "flex", flexDirection: "column", width: 280, gap: 8 }}>
        <strong style={{ fontSize: "1.35rem", marginBottom: 16 }}>Excalidraw</strong>
        <button type="button" onClick={props.onNew} style={rowStyle}>New <span>Ctrl+N</span></button>
        <button type="button" onClick={props.onOpen} style={rowStyle}>Open <span>Ctrl+O</span></button>
        {props.status ? <div style={{ color: "var(--excalidraw-muted)", fontSize: "0.85rem" }}>{props.status}</div> : null}
        <div style={{ color: "var(--excalidraw-muted)", marginTop: 12 }}>Recent</div>
        {props.recent.length === 0 ? <div style={{ color: "var(--excalidraw-muted)" }}>No recent files</div> : null}
        {props.recent.map((item) => (
          <button key={item.path} type="button" onClick={() => props.onOpenRecent(item.path)} style={{ ...rowStyle, background: "transparent" }}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const rowStyle: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  border: "none",
  background: "transparent",
  color: "var(--excalidraw-text)",
  cursor: "pointer",
  padding: "0.45rem 0",
  fontSize: "1rem",
};
```

Create `frontend/src/Header.tsx`:

```tsx
export interface HeaderProps {
  filename: string;
  dirty: boolean;
  syncStatus: "Synced" | "Reloading" | "Conflict" | "Parse error";
  preview: "dark" | "light" | null;
  onReload: () => void;
  onTogglePreview: () => void;
}

export function Header(props: HeaderProps) {
  return (
    <header style={{ height: 36, display: "flex", alignItems: "center", gap: 12, padding: "0 12px", background: "var(--excalidraw-header)", color: "var(--excalidraw-text)" }}>
      <span>{props.filename}{props.dirty ? " *" : ""}</span>
      <span style={{ color: "var(--excalidraw-muted)" }}>{props.syncStatus}</span>
      <button type="button" onClick={props.onReload}>Reload</button>
      <button type="button" onClick={props.onTogglePreview}>
        {props.preview ? `Preview ${props.preview}` : "Preview theme"}
      </button>
    </header>
  );
}
```

Create `frontend/src/ConflictPrompt.tsx`:

```tsx
export interface ConflictPromptProps {
  onReloadDiscard: () => void;
  onKeepMine: () => void;
  onCancel: () => void;
}

export function ConflictPrompt(props: ConflictPromptProps) {
  return (
    <div style={{ display: "flex", gap: 8, padding: 8, background: "var(--excalidraw-surface)", color: "var(--excalidraw-text)" }}>
      <span>The file changed on disk.</span>
      <button type="button" onClick={props.onReloadDiscard}>Reload & discard</button>
      <button type="button" onClick={props.onKeepMine}>Keep mine & save</button>
      <button type="button" onClick={props.onCancel}>Cancel</button>
    </div>
  );
}
```

Create `frontend/src/offline-export-download-hook.ts`:

```typescript
export interface ExportSaveHandlers {
  saveExportBlob: (input: { filename: string; blob: Blob }) => Promise<{ ok: true; path: string } | { ok: false; cancelled: boolean; message?: string }>;
  onSaved?: (path: string) => void;
  onError?: (message: string) => void;
}

let handlers: ExportSaveHandlers | null = null;
let installed = false;

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

export function installExportDownloadHook(next: ExportSaveHandlers): void {
  handlers = next;
  if (installed) return;
  installed = true;
  const origCreate = document.createElement.bind(document);
  document.createElement = ((tagName: string, options?: ElementCreationOptions) => {
    const el = origCreate(tagName, options);
    if (tagName.toLowerCase() !== "a" || !handlers) return el;
    const anchor = el as HTMLAnchorElement;
    const origClick = anchor.click.bind(anchor);
    anchor.click = () => {
      const name = anchor.download?.toLowerCase() ?? "";
      if ((name.endsWith(".png") || name.endsWith(".svg")) && anchor.href.startsWith("blob:")) {
        void (async () => {
          const current = handlers;
          if (!current) return;
          const blob = await (await fetch(anchor.href)).blob();
          const result = await current.saveExportBlob({ filename: anchor.download, blob });
          URL.revokeObjectURL(anchor.href);
          if (result.ok) current.onSaved?.(result.path);
          else if (!result.cancelled && result.message) current.onError?.(result.message);
        })();
        return;
      }
      origClick();
    };
    return el;
  }) as typeof document.createElement;
}

export { blobToBase64 };
```

Create `frontend/src/App.tsx`:

```tsx
import { useCallback, useEffect, useRef, useState } from "react";
import { Excalidraw } from "@excalidraw/excalidraw";
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { StartScreen } from "./StartScreen";
import { Header } from "./Header";
import { ConflictPrompt } from "./ConflictPrompt";
import { AUTOSAVE_MS, shouldAutosave } from "./lib/autosave";
import { planReload } from "./lib/reload-guard";
import { dirtySceneKey, serializeScene } from "./lib/scene-serialize";
import { applyThemeToDocument, resolveExcalidrawTheme, type ResolvedTheme } from "./lib/theme";
import { blobToBase64, installExportDownloadHook } from "./offline-export-download-hook";
import {
  autosaveScene,
  closeWindow,
  confirmUnsaved,
  connectBridge,
  listRecent,
  onAssetChanged,
  onControlCommand,
  onFileChanged,
  onThemeChanged,
  pickExport,
  pickOpen,
  pickSave,
  readLibrary,
  readScene,
  ready,
  removeRecent,
  beginUntitled,
  setDocumentPath,
  setWindowTitle,
  writeExport,
  writeLibrary,
  writeScene,
} from "./bridge/exoff-bridge";

type AppMode = "start" | "canvas";
type SyncStatus = "Synced" | "Reloading" | "Conflict" | "Parse error";

const fallbackTheme: ResolvedTheme = {
  mode: "dark",
  excalidrawTheme: "dark",
  background: "#1a1b26",
  dark_background: "#13141c",
  darker_background: "#0e0e14",
  foreground: "#a9b1d6",
  accent: "#7aa2f7",
  selection: "#292e42",
  muted: "#414868",
};

function basename(path: string): string {
  return path.split("/").pop() || path;
}

export default function App() {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const pathRef = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  const sceneRef = useRef({ elements: [] as ExcalidrawElement[], appState: {} as Record<string, unknown>, files: {} as BinaryFiles });
  const autosaveTimer = useRef<number | null>(null);
  const dialogOpenRef = useRef(false);
  const reloadingRef = useRef(false);
  const conflictOpenRef = useRef(false);
  const conflictPausedRef = useRef(false);
  const viewportRef = useRef<{ scrollX: number; scrollY: number; zoom: AppState["zoom"] } | null>(null);

  const [mode, setMode] = useState<AppMode>("start");
  const [recent, setRecent] = useState<{ path: string; label: string }[]>([]);
  const [status, setStatus] = useState("");
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("Synced");
  const [dirty, setDirty] = useState(false);
  const [pathLabel, setPathLabel] = useState("Untitled");
  const [conflictOpen, setConflictOpen] = useState(false);
  const [theme, setTheme] = useState<ResolvedTheme>(fallbackTheme);
  const [preview, setPreview] = useState<"dark" | "light" | null>(null);
  const [docKey, setDocKey] = useState(0);
  const savedSceneKeyRef = useRef("");
  const [initialData, setInitialData] = useState<{ elements: ExcalidrawElement[]; appState: Partial<AppState>; files: BinaryFiles; libraryItems?: readonly unknown[] }>({
    elements: [],
    appState: { currentItemFontFamily: 1 },
    files: {},
  });

  const refreshRecent = useCallback(async () => {
    const data = await listRecent();
    setRecent(data.paths.map((path) => ({ path, label: basename(path) })));
  }, []);

  const markDirty = (next: boolean) => {
    dirtyRef.current = next;
    setDirty(next);
  };

  const scheduleAutosave = useCallback(() => {
    if (autosaveTimer.current !== null) window.clearTimeout(autosaveTimer.current);
    autosaveTimer.current = window.setTimeout(async () => {
      if (!shouldAutosave({
        path: pathRef.current,
        dirty: dirtyRef.current,
        dialogOpen: dialogOpenRef.current,
        reloading: reloadingRef.current,
        conflictOpen: conflictOpenRef.current,
        conflictPaused: conflictPausedRef.current,
      })) return;
      const path = pathRef.current;
      if (!path) return;
      const result = await autosaveScene(path, serializeScene(sceneRef.current));
      if (result.conflict) {
        conflictOpenRef.current = true;
        setConflictOpen(true);
        setSyncStatus("Conflict");
        return;
      }
      if (!result.ok) {
        setStatus(`Autosave failed: ${result.error ?? "unknown error"}`);
        return;
      }
      savedSceneKeyRef.current = dirtySceneKey(sceneRef.current);
      markDirty(false);
      setSyncStatus("Synced");
      setStatus("Autosaved");
    }, AUTOSAVE_MS);
  }, []);

  const mountScene = (doc: { path: string; elements: ExcalidrawElement[]; appState: Partial<AppState>; files: BinaryFiles }, scrollToContent: boolean) => {
    pathRef.current = doc.path;
    sceneRef.current = { elements: doc.elements, appState: doc.appState, files: doc.files };
    savedSceneKeyRef.current = dirtySceneKey(sceneRef.current);
    markDirty(false);
    setInitialData((current) => ({ elements: doc.elements, appState: doc.appState, files: doc.files, libraryItems: current.libraryItems }));
    setDocKey((key) => key + 1);
    setMode("canvas");
    setPathLabel(basename(doc.path));
    void setWindowTitle(`Excalidraw — ${doc.path}`);
    void setDocumentPath(doc.path);
    if (!scrollToContent && viewportRef.current && apiRef.current) {
      apiRef.current.updateScene({ appState: viewportRef.current });
    }
  };

  const openPath = useCallback(async (path: string, initial: boolean) => {
    try {
      const doc = await readScene(path) as unknown as { path: string; elements: ExcalidrawElement[]; appState: Partial<AppState>; files: BinaryFiles; warnings?: string[] };
      mountScene(doc, initial);
      if (doc.warnings?.length) setStatus(doc.warnings.join("; "));
      await refreshRecent();
      if (initial) {
        window.setTimeout(() => apiRef.current?.scrollToContent(), 0);
      }
    } catch (error) {
      setSyncStatus("Parse error");
      setStatus(String(error));
      if (initial) {
        setMode("start");
        pathRef.current = null;
      }
    }
  }, [refreshRecent]);

  const reloadFromDisk = useCallback(async (preserveViewport: boolean) => {
    const path = pathRef.current;
    if (!path) return;
    reloadingRef.current = true;
    setSyncStatus("Reloading");
    if (preserveViewport && apiRef.current) {
      const appState = apiRef.current.getAppState();
      viewportRef.current = { scrollX: appState.scrollX, scrollY: appState.scrollY, zoom: appState.zoom };
    }
    try {
      const doc = await readScene(path) as unknown as { path: string; elements: ExcalidrawElement[]; appState: Partial<AppState>; files: BinaryFiles };
      mountScene(doc, false);
      if (preserveViewport && viewportRef.current) {
        apiRef.current?.updateScene({ appState: viewportRef.current });
      }
      setSyncStatus("Synced");
      conflictOpenRef.current = false;
      conflictPausedRef.current = false;
      setConflictOpen(false);
    } catch (error) {
      setSyncStatus("Parse error");
      setStatus(String(error));
    } finally {
      reloadingRef.current = false;
    }
  }, []);

  const requestReload = useCallback(async () => {
    const plan = planReload({ mode, path: pathRef.current, dirty: dirtyRef.current });
    if (plan.kind === "noop") return;
    if (plan.kind === "prompt_conflict") {
      conflictOpenRef.current = true;
      setConflictOpen(true);
      setSyncStatus("Conflict");
      return;
    }
    await reloadFromDisk(true);
  }, [mode, reloadFromDisk]);

  const saveCurrent = useCallback(async (forcePicker: boolean) => {
    let path = pathRef.current;
    if (!path || forcePicker) {
      dialogOpenRef.current = true;
      const picked = await pickSave(path ?? `${basename("drawing.excalidraw")}`);
      dialogOpenRef.current = false;
      if (picked.cancelled || typeof picked.path !== "string") return false;
      path = picked.path;
    }
    const result = await writeScene(path, serializeScene(sceneRef.current));
    if (!result.ok) {
      setStatus(`Save failed: ${String(result.error ?? "unknown error")}`);
      return false;
    }
    pathRef.current = path;
    savedSceneKeyRef.current = dirtySceneKey(sceneRef.current);
    markDirty(false);
    conflictPausedRef.current = false;
    setPathLabel(basename(path));
    await refreshRecent();
    setStatus(`Saved ${path}`);
    return true;
  }, [refreshRecent]);

  const unsavedGate = useCallback(async () => {
    if (!dirtyRef.current) return true;
    if (pathRef.current) return saveCurrent(false);
    dialogOpenRef.current = true;
    const choice = await confirmUnsaved("Untitled");
    dialogOpenRef.current = false;
    if (choice.choice === "cancel") return false;
    if (choice.choice === "discard") return true;
    return saveCurrent(true);
  }, [saveCurrent]);

  useEffect(() => {
    void (async () => {
      await connectBridge();
      applyThemeToDocument(fallbackTheme);
      onThemeChanged((themeJson) => {
        const next = JSON.parse(themeJson) as ResolvedTheme;
        setTheme(next);
        setPreview(null);
        applyThemeToDocument(next);
      });
      onFileChanged(() => {
        if (!dirtyRef.current) void reloadFromDisk(true);
        else {
          conflictOpenRef.current = true;
          setConflictOpen(true);
          setSyncStatus("Conflict");
        }
      });
      onAssetChanged(() => {
        if (pathRef.current) void reloadFromDisk(true);
      });
      onControlCommand((payloadJson) => {
        const command = JSON.parse(payloadJson) as { cmd: string; path?: string; untitled?: boolean };
        if (command.cmd === "reload") void requestReload();
        if (command.cmd === "open" && command.path) void openPath(command.path, true);
        if (command.cmd === "open" && !command.path && command.untitled) {
          pathRef.current = null;
          markDirty(false);
          setMode("canvas");
          setPathLabel("Untitled");
          void beginUntitled();
        } else if (command.cmd === "open" && !command.path) {
          pathRef.current = null;
          markDirty(false);
          setMode("start");
          void setDocumentPath("");
          void refreshRecent();
        }
      });
      await refreshRecent();
      const library = await readLibrary();
      const parsedLibrary = JSON.parse(library.libraryJson) as { libraryItems?: unknown[] };
      setInitialData((current) => ({ ...current, libraryItems: parsedLibrary.libraryItems ?? [] }));
      const launch = window.__EXOFF_LAUNCH__;
      if (launch?.file) await openPath(launch.file, true);
      else if (launch?.isNew) {
        setMode("canvas");
        pathRef.current = null;
        setPathLabel("Untitled");
        void setWindowTitle("Excalidraw — Untitled");
      }
      await ready();
    })();
  }, [openPath, refreshRecent, reloadFromDisk, requestReload]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.ctrlKey) return;
      const key = event.key.toLowerCase();
      if (key === "n") { event.preventDefault(); void unsavedGate().then((ok) => { if (!ok) return; pathRef.current = null; markDirty(false); setMode("canvas"); setPathLabel("Untitled"); void beginUntitled(); }); }
      if (key === "o") { event.preventDefault(); void unsavedGate().then(async (ok) => { if (!ok) return; dialogOpenRef.current = true; const picked = await pickOpen(); dialogOpenRef.current = false; if (typeof picked.path === "string") await openPath(picked.path, true); }); }
      if (key === "s" && event.shiftKey) { event.preventDefault(); void saveCurrent(true); }
      else if (key === "s") { event.preventDefault(); void saveCurrent(false); }
      if (key === "r") { event.preventDefault(); void requestReload(); }
      if (key === "w") { event.preventDefault(); void unsavedGate().then((ok) => { if (!ok) return; pathRef.current = null; markDirty(false); setMode("start"); void setDocumentPath(""); void refreshRecent(); }); }
      if (key === "q") { event.preventDefault(); void unsavedGate().then((ok) => { if (ok) void closeWindow(); }); }
      if (key === "e" && event.shiftKey) { event.preventDefault(); apiRef.current?.updateScene({ appState: { openDialog: { name: "imageExport" } } }); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openPath, refreshRecent, requestReload, saveCurrent, unsavedGate]);

  useEffect(() => {
    installExportDownloadHook({
      saveExportBlob: async ({ filename, blob }) => {
        dialogOpenRef.current = true;
        const format = filename.toLowerCase().endsWith(".svg") ? "svg" : "png";
        const picked = await pickExport(filename, format);
        if (picked.cancelled || typeof picked.path !== "string") {
          dialogOpenRef.current = false;
          return { ok: false, cancelled: true };
        }
        await writeExport(picked.path, await blobToBase64(blob), format);
        dialogOpenRef.current = false;
        return { ok: true, path: picked.path };
      },
      onSaved: (path) => setStatus(`Exported ${path}`),
      onError: (message) => setStatus(`Export failed: ${message}`),
    });
  }, []);

  if (mode === "start") {
    return (
      <StartScreen
        recent={recent}
        status={status}
        onNew={() => { setMode("canvas"); pathRef.current = null; setPathLabel("Untitled"); void beginUntitled(); }}
        onOpen={() => { void pickOpen().then((picked) => { if (typeof picked.path === "string") void openPath(picked.path, true); }); }}
        onOpenRecent={(path) => {
          void openPath(path, true).then(async () => {
            if (pathRef.current !== path) {
              await removeRecent(path);
              setStatus(`Missing file removed from recent: ${path}`);
              await refreshRecent();
            }
          });
        }}
      />
    );
  }

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
      <Header
        filename={pathLabel}
        dirty={dirty}
        syncStatus={syncStatus}
        preview={preview}
        onReload={() => void requestReload()}
        onTogglePreview={() => setPreview((current) => current === "light" ? "dark" : current === "dark" ? null : (theme.mode === "dark" ? "light" : "dark"))}
      />
      {conflictOpen ? (
        <ConflictPrompt
          onReloadDiscard={() => void reloadFromDisk(true)}
          onKeepMine={() => void saveCurrent(false).then(() => { setConflictOpen(false); conflictOpenRef.current = false; })}
          onCancel={() => { setConflictOpen(false); conflictOpenRef.current = false; conflictPausedRef.current = true; setSyncStatus("Conflict"); }}
        />
      ) : null}
      {syncStatus === "Parse error" ? <div style={{ padding: 8, background: "var(--excalidraw-surface)" }}>{status}</div> : null}
      <div style={{ flex: 1 }}>
        <Excalidraw
          key={docKey}
          excalidrawAPI={(api) => { apiRef.current = api; }}
          initialData={initialData}
          theme={resolveExcalidrawTheme(theme, preview)}
          onChange={(elements, appState, files) => {
            const next = { elements: [...elements], appState: appState as unknown as Record<string, unknown>, files };
            sceneRef.current = next;
            const key = dirtySceneKey(next);
            if (key === savedSceneKeyRef.current) {
              markDirty(false);
              return;
            }
            markDirty(true);
            setPathLabel(pathRef.current ? basename(pathRef.current) : "Untitled");
            scheduleAutosave();
          }}
          onLibraryChange={(items) => { void writeLibrary(JSON.stringify({ type: "excalidrawlib", version: 2, libraryItems: items })); }}
        />
      </div>
    </div>
  );
}
```

- [ ] **Step 7: Build the frontend and confirm `dist` is produced**

Run:

```bash
cd frontend && pnpm test && pnpm build
test -f dist/index.html && echo dist-ok
```

Expected: tests PASS, Vite build succeeds, `dist-ok`.

- [ ] **Step 8: Commit**

```bash
git add frontend
git commit -m "feat: add React frontend with exoffBridge and Omarchy theming"
```

Do not commit `frontend/node_modules` or leave a stale smoke `index.html` as the only dist file. `frontend/dist` stays gitignored; the build produces it.

---

### Task 5: Omarchy QuickShell plugin

**Files:**
- Create: `manifest.json`
- Create: `PayloadParse.js`
- Create: `WindowMap.js`
- Create: `Plugin.qml`
- Create: `Service.qml`
- Create: `tests/test_payload_parse.js`
- Create: `tests/test_window_map.js`

**Interfaces:**
- Consumes: `parseColorsToml(text)`, `themeToJson(theme)` from Task 1; host binary `host/build/omarchy-excalidraw` from Task 3; host argv `--file`, `--new`, `--control-socket`, `--theme-file`; control commands `focus`, `reload`, `theme`, `open`; events `ready`, `pathChanged`, `closed`
- Produces: `parseSummonPayload(payloadJson)`, `decideSpawn(map, request)`, `rekeyWindow(map, fromKey, toPath, pid)`, `removePid(map, pid)`, `listWindows(map)`; IPC methods `open(path)`, `new()`, `reload(path)`, `list()`; service methods `openPath(path)`, `openStart()`, `openNew()`, `reloadPath(path)`, `listJson()`

- [ ] **Step 1: Write the failing payload and window-map tests**

Create `tests/test_payload_parse.js`:

```javascript
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function load(name) {
  const source = fs.readFileSync(path.join(__dirname, "..", name), "utf8").replace(/^\s*\.pragma library\s*/, "");
  const module = { exports: {} };
  vm.runInNewContext(source, { module, exports: module.exports });
  return module.exports;
}

describe("parseSummonPayload", () => {
  it("opens the start screen for empty, {}, and invalid JSON", () => {
    const payload = load("PayloadParse.js");
    assert.deepEqual(payload.parseSummonPayload(""), { ok: true, path: null });
    assert.deepEqual(payload.parseSummonPayload("{}"), { ok: true, path: null });
    assert.deepEqual(payload.parseSummonPayload("not-json"), { ok: true, path: null });
  });

  it("accepts an absolute path", () => {
    const payload = load("PayloadParse.js");
    assert.deepEqual(payload.parseSummonPayload('{"path":"/abs/diagram.excalidraw"}'), {
      ok: true,
      path: "/abs/diagram.excalidraw",
    });
  });

  it("rejects a relative path", () => {
    const payload = load("PayloadParse.js");
    assert.equal(payload.parseSummonPayload('{"path":"diagram.excalidraw"}').ok, false);
  });
});
```

Create `tests/test_window_map.js`:

```javascript
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function load(name) {
  const source = fs.readFileSync(path.join(__dirname, "..", name), "utf8").replace(/^\s*\.pragma library\s*/, "");
  const module = { exports: {} };
  vm.runInNewContext(source, { module, exports: module.exports });
  return module.exports;
}

describe("decideSpawn", () => {
  it("focuses an existing start window and an existing file window", () => {
    const wm = load("WindowMap.js");
    const map = {
      start: { path: null, pid: 11, kind: "start" },
      "/tmp/a.excalidraw": { path: "/tmp/a.excalidraw", pid: 12, kind: "file" },
    };
    assert.equal(wm.decideSpawn(map, { kind: "start" }).action, "focus");
    assert.equal(wm.decideSpawn(map, { kind: "open", path: "/tmp/a.excalidraw", exists: true }).action, "focus");
  });

  it("sends open to the start window when the file exists", () => {
    const wm = load("WindowMap.js");
    const map = { start: { path: null, pid: 11, kind: "start" } };
    const decision = wm.decideSpawn(map, { kind: "open", path: "/tmp/a.excalidraw", exists: true });
    assert.equal(decision.action, "sendOpen");
    assert.equal(decision.key, "start");
  });

  it("spawns for a missing start window, a new file window, and new()", () => {
    const wm = load("WindowMap.js");
    assert.equal(wm.decideSpawn({}, { kind: "start" }).action, "spawn");
    assert.equal(wm.decideSpawn({}, { kind: "open", path: "/tmp/a.excalidraw", exists: true }).action, "spawn");
    assert.equal(wm.decideSpawn({}, { kind: "new" }).action, "spawn");
  });

  it("errors when the open path is missing", () => {
    const wm = load("WindowMap.js");
    const decision = wm.decideSpawn({}, { kind: "open", path: "/tmp/missing.excalidraw", exists: false });
    assert.equal(decision.action, "error");
  });
});

describe("rekeyWindow", () => {
  it("moves a start window onto a file path", () => {
    const wm = load("WindowMap.js");
    const map = { start: { path: null, pid: 11, kind: "start" } };
    const result = wm.rekeyWindow(map, "start", "/tmp/a.excalidraw", 11);
    assert.equal(result.conflictKey, null);
    assert.equal(result.map["/tmp/a.excalidraw"].pid, 11);
    assert.equal(result.map.start, undefined);
  });

  it("reports a conflict when another window already owns the path", () => {
    const wm = load("WindowMap.js");
    const map = {
      start: { path: null, pid: 11, kind: "start" },
      "/tmp/a.excalidraw": { path: "/tmp/a.excalidraw", pid: 12, kind: "file" },
    };
    const result = wm.rekeyWindow(map, "start", "/tmp/a.excalidraw", 11);
    assert.equal(result.conflictKey, "/tmp/a.excalidraw");
    assert.equal(result.map.start.pid, 11);
  });
});
```

- [ ] **Step 2: Run the plugin unit tests and confirm they fail**

Run:

```bash
node --test tests/test_payload_parse.js tests/test_window_map.js
```

Expected: FAIL with `ENOENT` for `PayloadParse.js` and `WindowMap.js`.

- [ ] **Step 3: Implement `PayloadParse.js` and `WindowMap.js`**

Create `PayloadParse.js`:

```javascript
.pragma library

function parseSummonPayload(payloadJson) {
  var raw = String(payloadJson || "").trim();
  if (!raw) return { ok: true, path: null };
  var parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { ok: true, path: null };
  }
  if (!parsed || typeof parsed !== "object" || !parsed.path) return { ok: true, path: null };
  var path = String(parsed.path);
  if (path.charAt(0) !== "/") return { ok: false, error: "path must be absolute" };
  return { ok: true, path: path };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { parseSummonPayload: parseSummonPayload };
}
```

Create `WindowMap.js`:

```javascript
.pragma library

function cloneMap(map) {
  var next = {};
  for (var key in map) next[key] = map[key];
  return next;
}

function decideSpawn(map, request) {
  if (request.kind === "start") {
    if (map.start) return { action: "focus", key: "start", error: "" };
    return { action: "spawn", key: "start", error: "" };
  }
  if (request.kind === "new") {
    return { action: "spawn", key: "untitled", error: "" };
  }
  if (request.kind === "open") {
    if (!request.exists) return { action: "error", key: "", error: "file missing" };
    if (map[request.path]) return { action: "focus", key: request.path, error: "" };
    if (map.start) return { action: "sendOpen", key: "start", error: "" };
    return { action: "spawn", key: request.path, error: "" };
  }
  return { action: "error", key: "", error: "unknown request" };
}

function rekeyWindow(map, fromKey, toPath, pid) {
  var next = cloneMap(map);
  var entry = next[fromKey];
  if (!entry) return { map: next, conflictKey: null };
  var targetKey = toPath ? toPath : "start";
  if (next[targetKey] && next[targetKey].pid !== pid) {
    return { map: map, conflictKey: targetKey };
  }
  delete next[fromKey];
  next[targetKey] = {
    path: toPath,
    pid: pid,
    kind: toPath ? "file" : "start"
  };
  return { map: next, conflictKey: null };
}

function removePid(map, pid) {
  var next = {};
  for (var key in map) {
    if (map[key].pid !== pid) next[key] = map[key];
  }
  return next;
}

function listWindows(map) {
  var windows = [];
  for (var key in map) {
    windows.push({
      path: map[key].path,
      pid: map[key].pid,
      kind: map[key].kind
    });
  }
  return windows;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    decideSpawn: decideSpawn,
    rekeyWindow: rekeyWindow,
    removePid: removePid,
    listWindows: listWindows
  };
}
```

- [ ] **Step 4: Run the plugin unit tests and confirm they pass**

Run:

```bash
node --test tests/test_payload_parse.js tests/test_window_map.js
```

Expected: PASS.

- [ ] **Step 5: Write `manifest.json`, `Plugin.qml`, and `Service.qml`**

Create `manifest.json`:

```json
{
  "schemaVersion": 1,
  "id": "gfaurobert.excalidraw-offline",
  "name": "Excalidraw",
  "version": "0.1.0",
  "author": "Gregor Faurobert",
  "license": "MIT",
  "description": "Local Excalidraw drawings for Omarchy, with live reload for agent-edited .excalidraw files.",
  "kinds": ["panel", "service"],
  "keepLoaded": true,
  "entryPoints": {
    "panel": "Plugin.qml",
    "service": "Service.qml"
  }
}
```

Create `Plugin.qml`:

```qml
import QtQuick
import "PayloadParse.js" as PayloadParse

Item {
    id: root
    property string omarchyPath
    property var shell
    property var manifest
    property var service
    property bool opened: false

    function open(payloadJson) {
        root.opened = true
        var parsed = PayloadParse.parseSummonPayload(payloadJson)
        if (!parsed.ok) {
            if (root.service && root.service.logError)
                root.service.logError(parsed.error)
            root.close()
            return
        }
        if (root.service) {
            if (parsed.path) root.service.openPath(parsed.path)
            else root.service.openStart()
        }
        root.close()
    }

    function close() {
        root.opened = false
        if (root.shell && root.manifest)
            root.shell.hide(root.manifest.id)
    }
}
```

Create `Service.qml`. This file owns the window map, theme watch, host processes, and IPC. Use one `HostSession` object per window so each process has its own socket.

`IpcHandler` methods return a string immediately. File readability is checked with a blocking `FileView` probe. The host canonicalizes `--file` and reports that path in `ready`. The service keys the window map by the path it spawned with, then rekeys to the canonical path from `ready` and records an alias from the requested path to the canonical path. A second summon of the same absolute path, or of a path already aliased to an open canonical path, focuses the existing window. If a symlink and its target both resolve to one canonical path before the alias exists, the later `ready` event finds the conflict, focuses the existing window, and closes the duplicate spawn. A later `pathChanged` conflict focuses the existing window and tells the requesting host to restore its previous document.

```qml
import QtQuick
import Quickshell
import Quickshell.Io
import "ThemeParse.js" as ThemeParse
import "WindowMap.js" as WindowMap

Item {
    id: root
    property var shell
    property var manifest
    property string pluginDir: {
        var url = Qt.resolvedUrl(".").toString()
        return decodeURIComponent(url.replace("file://", "")).replace(/\/$/, "")
    }
    property string hostBinary: pluginDir + "/host/build/omarchy-excalidraw"
    property string runtimeDir: (Quickshell.env("XDG_RUNTIME_DIR") || "/tmp") + "/gfaurobert.excalidraw-offline"
    property string themeFile: runtimeDir + "/theme.json"
    property var windowMap: ({})
    property var pathAlias: ({})
    property var lastTheme: ThemeParse.parseColorsToml("")
    property bool hasGoodTheme: false
    property int nextSessionId: 1
    property var sessions: []

    function logError(message) {
        console.warn("gfaurobert.excalidraw-offline: " + message)
    }

    function fileReadable(path) {
        probe.blockAllReads = true
        probe.printErrors = false
        if (probe.path === path)
            probe.path = ""
        probe.path = path
        try {
            probe.text()
            return probe.loaded
        } catch (error) {
            return false
        }
    }

    function lookupKey(path) {
        if (root.windowMap[path]) return path
        if (root.pathAlias[path] && root.windowMap[root.pathAlias[path]]) return root.pathAlias[path]
        return path
    }

    function writeThemeFile() {
        themeFileView.setText(ThemeParse.themeToJson(root.lastTheme))
        for (var i = 0; i < root.sessions.length; i++)
            root.sessions[i].sendCommand({ cmd: "theme" })
    }

    function findSessionByKey(key) {
        for (var i = 0; i < root.sessions.length; i++) {
            if (root.sessions[i].mapKey === key) return root.sessions[i]
        }
        return null
    }

    function spawnHost(args, mapKey, kind, requestedPath) {
        if (!root.fileReadable(root.hostBinary)) {
            root.logError("host binary missing; run make build: " + root.hostBinary)
            return null
        }
        var session = sessionComponent.createObject(root, {
            mapKey: mapKey,
            kind: kind,
            requestedPath: requestedPath || "",
            documentPath: requestedPath || "",
            commandArgs: args
        })
        root.sessions = root.sessions.concat([session])
        session.start()
        return session
    }

    function focusKey(key) {
        var session = findSessionByKey(key)
        if (session) session.focus()
    }

    function openStart() {
        var decision = WindowMap.decideSpawn(root.windowMap, { kind: "start" })
        if (decision.action === "focus") {
            focusKey(decision.key)
            return JSON.stringify({ ok: true, path: null, focused: true })
        }
        var session = spawnHost(["--control-socket", "", "--theme-file", root.themeFile], "start", "start", "")
        if (!session) return JSON.stringify({ ok: false, error: "host binary missing" })
        return JSON.stringify({ ok: true, path: null, focused: false })
    }

    function openNew() {
        var session = spawnHost(["--new", "--control-socket", "", "--theme-file", root.themeFile], "untitled", "untitled", "")
        if (!session) return JSON.stringify({ ok: false, error: "host binary missing" })
        return JSON.stringify({ ok: true, pid: session.pid })
    }

    function openPath(path) {
        if (!path || path.charAt(0) !== "/")
            return JSON.stringify({ ok: false, error: "path must be absolute" })
        if (!root.fileReadable(path)) {
            root.logError("missing or unreadable drawing: " + path)
            return JSON.stringify({ ok: false, error: "file missing" })
        }
        var key = root.lookupKey(path)
        var decision = WindowMap.decideSpawn(root.windowMap, { kind: "open", path: key, exists: true })
        if (decision.action === "focus") {
            focusKey(decision.key)
            return JSON.stringify({ ok: true, path: decision.key, focused: true })
        }
        if (decision.action === "sendOpen") {
            var startSession = findSessionByKey("start")
            if (startSession) startSession.sendCommand({ cmd: "open", path: path })
            return JSON.stringify({ ok: true, path: path, focused: true })
        }
        var session = spawnHost(["--file", path, "--control-socket", "", "--theme-file", root.themeFile], path, "file", path)
        if (!session) return JSON.stringify({ ok: false, error: "host binary missing" })
        return JSON.stringify({ ok: true, path: path, focused: false })
    }

    function reloadPath(path) {
        var session = findSessionByKey(root.lookupKey(path))
        if (!session) return JSON.stringify({ ok: false, error: "no window has that path" })
        session.sendCommand({ cmd: "reload" })
        return JSON.stringify({ ok: true })
    }

    function listJson() {
        return JSON.stringify({ ok: true, windows: WindowMap.listWindows(root.windowMap) })
    }

    function rememberAlias(requestedPath, canonicalPath) {
        if (!requestedPath || !canonicalPath || requestedPath === canonicalPath) return
        var next = ({})
        for (var key in root.pathAlias) next[key] = root.pathAlias[key]
        next[requestedPath] = canonicalPath
        root.pathAlias = next
    }

    FileView {
        id: probe
        blockAllReads: true
        printErrors: false
    }

    Process {
        id: runtimeMkdir
        command: ["mkdir", "-p", root.runtimeDir]
        running: true
    }

    FileView {
        id: themeFileView
        path: root.themeFile
        atomicWrites: true
    }

    FileView {
        id: colorsFile
        path: Quickshell.env("HOME") + "/.local/state/omarchy/current/theme/colors.toml"
        watchChanges: true
        printErrors: false
        onLoaded: {
            root.lastTheme = ThemeParse.parseColorsToml(text())
            root.hasGoodTheme = true
            root.writeThemeFile()
        }
        onFileChanged: reload()
        onLoadFailed: {
            if (!root.hasGoodTheme) {
                root.lastTheme = ThemeParse.parseColorsToml("")
                root.writeThemeFile()
            }
        }
    }

    Component {
        id: sessionComponent
        HostSession {}
    }

    component HostSession: QtObject {
        id: session
        property string mapKey
        property string kind
        property string requestedPath: ""
        property string documentPath: ""
        property var commandArgs: []
        property int pid: 0
        property string socketPath: ""
        property int focusTries: 0

        function start() {
            session.socketPath = root.runtimeDir + "/host-" + root.nextSessionId + ".sock"
            root.nextSessionId += 1
            var args = [root.hostBinary]
            for (var i = 0; i < session.commandArgs.length; i++) {
                if (session.commandArgs[i] === "--control-socket") {
                    args.push("--control-socket")
                    args.push(session.socketPath)
                    i += 1
                    continue
                }
                if (session.commandArgs[i] === "") continue
                args.push(session.commandArgs[i])
            }
            hostProc.command = args
            hostProc.running = true
            if (hostProc.processId) session.pid = hostProc.processId
        }

        function sendCommand(command) {
            if (!sock.connected) return false
            sock.write(JSON.stringify(command) + "\n")
            sock.flush()
            return true
        }

        function focus() {
            session.focusTries = 0
            focusTimer.restart()
        }

        function restorePreviousDocument() {
            if (session.documentPath)
                session.sendCommand({ cmd: "open", path: session.documentPath })
            else if (session.kind === "untitled")
                session.sendCommand({ cmd: "open", path: "", untitled: true })
            else
                session.sendCommand({ cmd: "open", path: "" })
        }

        Process {
            id: hostProc
            stderr: StdioCollector {
                id: hostErr
                onStreamFinished: if (hostErr.text) root.logError(hostErr.text)
            }
            onStarted: session.pid = hostProc.processId
            onExited: function(code, status) {
                root.windowMap = WindowMap.removePid(root.windowMap, session.pid)
                sock.connected = false
                cleanupSock.command = ["rm", "-f", session.socketPath]
                cleanupSock.running = true
                if (code !== 0)
                    root.logError("host binary missing or crashed: " + root.hostBinary + " " + hostErr.text)
                root.sessions = root.sessions.filter(function(item) { return item !== session })
                session.destroy()
            }
        }

        Process { id: cleanupSock }

        Socket {
            id: sock
            path: session.socketPath
            parser: SplitParser {
                onRead: function(line) {
                    var event = JSON.parse(line)
                    if (event.event === "ready") {
                        var key = event.path ? event.path : (event.kind === "untitled" ? ("untitled:" + event.pid) : "start")
                        if (event.path && root.windowMap[event.path] && root.windowMap[event.path].pid !== event.pid) {
                            root.focusKey(event.path)
                            session.sendCommand({ cmd: "close" })
                            return
                        }
                        var next = WindowMap.removePid(root.windowMap, event.pid)
                        next[key] = { path: event.path, pid: event.pid, kind: event.kind }
                        root.windowMap = next
                        root.rememberAlias(session.requestedPath, event.path)
                        session.mapKey = key
                        session.pid = event.pid
                        session.kind = event.kind
                        session.documentPath = event.path ? event.path : ""
                    }
                    if (event.event === "pathChanged") {
                        var kind = event.kind ? event.kind : (event.path ? "file" : "start")
                        var target = event.path ? event.path : (kind === "untitled" ? ("untitled:" + session.pid) : "start")
                        if (target === "start" && root.windowMap.start && root.windowMap.start.pid !== session.pid) {
                            root.focusKey("start")
                            session.sendCommand({ cmd: "close" })
                            return
                        }
                        if (event.path && root.windowMap[event.path] && root.windowMap[event.path].pid !== session.pid) {
                            root.focusKey(event.path)
                            session.restorePreviousDocument()
                            return
                        }
                        var rekeyed = WindowMap.removePid(root.windowMap, session.pid)
                        rekeyed[target] = { path: event.path, pid: session.pid, kind: kind }
                        root.windowMap = rekeyed
                        session.mapKey = target
                        session.kind = kind
                        session.documentPath = event.path ? event.path : ""
                    }
                    if (event.event === "closed") {
                        root.windowMap = WindowMap.removePid(root.windowMap, event.pid)
                    }
                }
            }
            onConnectedChanged: {
                if (sock.connected && session.focusTries > 0) session.sendCommand({ cmd: "focus" })
            }
        }

        Timer {
            interval: 100
            repeat: true
            running: true
            onTriggered: {
                if (!sock.connected) sock.connected = true
            }
        }

        Timer {
            id: focusTimer
            interval: 100
            repeat: true
            onTriggered: {
                session.focusTries += 1
                if (session.sendCommand({ cmd: "focus" }) || session.focusTries >= 20) {
                    if (session.focusTries >= 20 && !sock.connected)
                        root.logError("focus retry exhausted for pid " + session.pid)
                    focusTimer.stop()
                }
            }
        }
    }

    IpcHandler {
        target: "excalidraw"

        function open(path: string): string {
            return root.openPath(path)
        }

        function new(): string {
            return root.openNew()
        }

        function reload(path: string): string {
            return root.reloadPath(path)
        }

        function list(): string {
            return root.listJson()
        }
    }

    Component.onCompleted: root.writeThemeFile()
}
```

`Plugin.qml` calls `service.openPath(path)` or `service.openStart()`. A relative summon path is rejected by `PayloadParse.parseSummonPayload` before the service is called. `openPath` returns the spec JSON, including `{"ok":false,"error":"file missing"}` and does not spawn. After `ready`, `list` reports the canonical path. A later `open` of the original symlink focuses that window through `pathAlias`.

- [ ] **Step 6: Lint the QML if the Omarchy tree is present**

Run:

```bash
node --test tests/test_theme_parse.js tests/test_payload_parse.js tests/test_window_map.js
if [ -n "${OMARCHY_PATH:-}" ]; then
  qmllint -I "$OMARCHY_PATH/shell" Plugin.qml Service.qml
fi
python3 -c 'import json; json.load(open("manifest.json")); print("manifest-ok")'
```

Expected: Node tests PASS, `manifest-ok`. `qmllint` succeeds when `OMARCHY_PATH` is set. On this cloud VM, Omarchy may be absent; record that and continue.

- [ ] **Step 7: Commit**

```bash
git add manifest.json PayloadParse.js WindowMap.js Plugin.qml Service.qml tests/test_payload_parse.js tests/test_window_map.js
git commit -m "feat: add Omarchy plugin service, panel shim, and IPC"
```

---

### Task 6: `@excalidraw/cli` packaging, Makefile, install script, README, and verification

**Files:**
- Create: `cli/package.json`
- Create: `cli/pnpm-lock.yaml`
- Create: `bin/excalidraw`
- Create: `Makefile`
- Create: `scripts/install.sh`
- Create: `scripts/cli-smoke.sh`
- Create: `LICENSE`
- Modify: `README.md`
- Create: `tests/fixtures/flow.mmd`
- Create: `tests/fixtures/diagram.json`

**Interfaces:**
- Consumes: `make`-built `host/build/omarchy-excalidraw`, `frontend/dist`, plugin files from Tasks 1-5
- Produces: `bin/excalidraw`, `cli/runtime/`, `make build`, `make test`, `scripts/install.sh`, README install and verification steps

- [ ] **Step 1: Write CLI fixtures and the failing smoke script check**

Create `tests/fixtures/flow.mmd`:

```text
flowchart LR
  A[Agent] --> B[Drawing]
  B --> C[Window]
```

Create `tests/fixtures/diagram.json`:

```json
{
  "nodes": [
    { "id": "agent", "label": "Agent" },
    { "id": "file", "label": "File" }
  ],
  "edges": [
    { "from": "agent", "to": "file" }
  ]
}
```

Create `scripts/cli-smoke.sh`:

```bash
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
```

- [ ] **Step 2: Run the smoke script and confirm it fails**

Run:

```bash
chmod +x scripts/cli-smoke.sh
scripts/cli-smoke.sh
```

Expected: FAIL because `bin/excalidraw` does not exist.

- [ ] **Step 3: Package `@excalidraw/cli@1.4.0` and write the wrapper**

Create `cli/package.json`:

```json
{
  "name": "excalidraw-offline-cli",
  "private": true,
  "version": "0.1.0",
  "dependencies": {
    "@excalidraw/cli": "1.4.0"
  },
  "packageManager": "pnpm@10.17.1"
}
```

Create `bin/excalidraw`. `@excalidraw/cli@1.4.0` publishes `"bin": { "excalidraw": "dist/main.js" }`:

```bash
#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUNTIME="$ROOT/cli/runtime"
NODE_BIN="${NODE_BIN:-node}"
CLI_ENTRY="$RUNTIME/node_modules/@excalidraw/cli/dist/main.js"

if ! command -v "$NODE_BIN" >/dev/null 2>&1; then
  echo "bin/excalidraw: node is missing; install Node.js 22 or newer" >&2
  exit 1
fi

NODE_MAJOR="$("$NODE_BIN" -p "process.versions.node.split('.')[0]")"
if [[ "$NODE_MAJOR" -lt 22 ]]; then
  echo "bin/excalidraw: Node.js 22 or newer is required; found $("$NODE_BIN" -v)" >&2
  exit 1
fi

if [[ ! -f "$CLI_ENTRY" ]]; then
  echo "bin/excalidraw: @excalidraw/cli runtime is missing; run make build" >&2
  exit 1
fi

exec "$NODE_BIN" "$CLI_ENTRY" "$@"
```

Copy a symlink-free runtime:

```bash
cd cli
pnpm --config.node-linker=hoisted install
cd ..
rm -rf cli/runtime
mkdir -p cli/runtime
cp -aL cli/node_modules cli/runtime/node_modules
find cli/runtime -type l -print
```

Expected: `find cli/runtime -type l` prints nothing.

Commit `cli/pnpm-lock.yaml`. Do not commit `cli/node_modules` or `cli/runtime`.

- [ ] **Step 4: Write the Makefile, install script, license, and README**

Create `Makefile`:

```makefile
.PHONY: build test host frontend cli clean

build: host frontend cli
	chmod +x bin/excalidraw scripts/install.sh scripts/cli-smoke.sh

host:
	cmake -S host -B host/build -DCMAKE_BUILD_TYPE=Release
	cmake --build host/build

frontend:
	cd frontend && pnpm install && pnpm build

cli:
	cd cli && pnpm install
	rm -rf cli/runtime
	mkdir -p cli/runtime
	cp -aL cli/node_modules cli/runtime/node_modules
	@if find cli/runtime -type l | grep -q .; then echo "cli/runtime contains symlinks" >&2; exit 1; fi

test: host
	node --test tests/test_theme_parse.js tests/test_payload_parse.js tests/test_window_map.js
	ctest --test-dir host/build --output-on-failure
	cd frontend && pnpm test
	scripts/cli-smoke.sh

clean:
	rm -rf host/build frontend/dist cli/runtime
```

Create `scripts/install.sh`:

```bash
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

if command -v omarchy-shell >/dev/null 2>&1; then
  omarchy-shell shell rescanPlugins || true
fi

echo "plugin ready at ${DEST}"
echo "enable with: omarchy plugin enable gfaurobert.excalidraw-offline"
```

When the checkout is already `$DEST`, `scripts/install.sh` builds in place and does not copy the tree onto itself. When the checkout lives elsewhere, both the default install and `--dev` copy the built tree to `$DEST`. `node_modules` stays out of the installed tree. `host/build/omarchy-excalidraw` is copied because the service launches that path.

Create `LICENSE`:

```text
MIT License

Copyright (c) 2026 Gregor Faurobert

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Replace `README.md` with:

```markdown
# gfaurobert.excalidraw-offline

Local Excalidraw drawings for Omarchy. A person edits in a desktop window. An agent writes the same `.excalidraw` file and renders PNG or SVG with the packaged CLI. The open window follows those writes.

## Requirements

- Omarchy with `omarchy-shell` and Hyprland
- Quickshell 0.3.2
- `qt6-base`, `qt6-declarative`, `qt6-webengine`, `qt6-webchannel`
- `cmake` and a C++ compiler
- Node.js 22 or newer, and `pnpm`
- A Chromium-family browser for `@excalidraw/cli`

## Build

```bash
make build
```

`make build` compiles `host/build/omarchy-excalidraw`, builds `frontend/dist`, and installs `@excalidraw/cli@1.4.0` into a symlink-free `cli/runtime/`.

## Install

Development or local install:

```bash
scripts/install.sh --dev
omarchy-shell shell rescanPlugins
omarchy plugin enable gfaurobert.excalidraw-offline
```

Later distribution install:

```bash
omarchy plugin add <git-url> --enable
cd ~/.config/omarchy/plugins/gfaurobert.excalidraw-offline
scripts/install.sh
```

`omarchy plugin add` clones the repository and does not compile the host. Run `scripts/install.sh` after adding the plugin. Until that build finishes, summon logs that the host binary is missing and the shell keeps running.

Validate the installed tree:

```bash
omarchy plugin validate ~/.config/omarchy/plugins/gfaurobert.excalidraw-offline
```

## Open a drawing

```bash
omarchy-shell shell summon gfaurobert.excalidraw-offline '{"path":"/abs/path/diagram.excalidraw"}'
omarchy-shell shell summon gfaurobert.excalidraw-offline ''
omarchy-shell excalidraw open /abs/path/diagram.excalidraw
omarchy-shell excalidraw new
omarchy-shell excalidraw reload /abs/path/diagram.excalidraw
omarchy-shell excalidraw list
```

An empty payload opens the start screen. A missing path is an error. The plugin does not create the file.

## Agent render

```bash
bin/excalidraw render drawing.excalidraw --out drawing.png
bin/excalidraw render drawing.excalidraw --out drawing.svg
bin/excalidraw render deck.excalidraw --all-frames --out slides/
bin/excalidraw mermaid flow.mmd --out flow.excalidraw
bin/excalidraw diagram diagram.json --out diagram.excalidraw
```

The GUI window is not required for CLI render.

## Optional keybinding

The plugin does not write Hyprland bindings. Example:

```lua
o.bind("SUPER + D", "Excalidraw", hl.dsp.exec_cmd("omarchy-shell shell summon gfaurobert.excalidraw-offline ''"))
```

## Tests

```bash
make test
```

Live desktop checks are listed in `docs/superpowers/plans/2026-12-21-excalidraw-omarchy-plugin.md` Task 6.
```

- [ ] **Step 5: Build everything and run the automated tests**

Run:

```bash
make build
make test
find . -path ./frontend/node_modules -prune -o -path ./cli/node_modules -prune -o -type l -print
```

Expected:
- `host/build/omarchy-excalidraw` exists and is executable.
- `frontend/dist/index.html` exists.
- `cli/runtime/node_modules/@excalidraw/cli/package.json` exists.
- `make test` prints passing Node tests, CTest, frontend tests, `png-ok`, `svg-ok`, `mermaid-ok`, and `diagram-ok`.
- `find ... -type l` prints no plugin-tree symlinks outside the ignored `node_modules` directories. `cli/runtime` contains no symlinks.

If CLI smoke tests fail because no Chromium-family browser is installed, install Chromium and re-run `scripts/cli-smoke.sh`. The GUI remains independent of that browser.

- [ ] **Step 6: Run the plugin validation commands when Omarchy is available**

On the Omarchy T490, after `scripts/install.sh --dev`:

```bash
omarchy plugin validate ~/.config/omarchy/plugins/gfaurobert.excalidraw-offline
qmllint -I "$OMARCHY_PATH/shell" ~/.config/omarchy/plugins/gfaurobert.excalidraw-offline/Plugin.qml ~/.config/omarchy/plugins/gfaurobert.excalidraw-offline/Service.qml
```

Expected: both commands succeed. The installed folder contains no symlinks.

- [ ] **Step 7: Run the live T490 E2E checklist**

Run these on the Omarchy ThinkPad T490 against stock Quickshell 0.3.2. Record pass or fail for each item.

1. Autosave: open a file, draw, wait past 1.5 seconds, confirm the file on disk changed and the header dirty marker cleared.
2. Agent external write, clean canvas: replace the open file with a different valid drawing via atomic rename. The window reloads in place and keeps pan and zoom.
3. Agent external write, dirty canvas: edit the canvas so it is dirty, then replace the file. The non-blocking prompt appears. **Reload & discard** loads the disk file. Repeat and choose **Keep mine & save**; the disk file then matches the canvas. Repeat and choose **Cancel**; the canvas stays dirty and autosave does not overwrite the disk file.
4. Live Omarchy theme switch: change the Omarchy theme while a window is open. The start screen or header colors and the Excalidraw theme update without restarting the window.
5. IPC summon and focus: `omarchy-shell shell summon gfaurobert.excalidraw-offline '{"path":"..."}'` opens the file. Summoning the same path again focuses the existing window and `omarchy-shell excalidraw list` still shows one entry for that path. An empty summon opens the start screen.
6. Host crash isolation: kill the host process. The shell and bar stay up. Summoning the same file opens a new window.
7. Corrupt external write: write invalid JSON over a clean open file. The canvas stays intact and the parse-error banner appears. Writing valid JSON clears the banner and reloads.

Also confirm:
- Missing `assets/` files warn and the rest of the drawing loads.
- `Ctrl+N`, `Ctrl+O`, `Ctrl+S`, `Ctrl+Shift+S`, `Ctrl+R`, `Ctrl+W`, `Ctrl+Q`, and `Ctrl+Shift+E` perform the actions in the spec.
- The header preview toggle changes Excalidraw theme for that window only and clears on the next Omarchy theme push.
- Untitled Close/New/Open/Quit shows Save / Don't Save / Cancel.
- Recent pick of a missing path prunes that entry and shows a status message.

- [ ] **Step 8: Commit**

```bash
git add Makefile README.md LICENSE bin/excalidraw scripts/install.sh scripts/cli-smoke.sh cli/package.json cli/pnpm-lock.yaml tests/fixtures/flow.mmd tests/fixtures/diagram.json
git commit -m "feat: package CLI, build, install, and verification"
```

---

## Spec coverage checklist

Use this list during implementation review. Every spec requirement maps to a task.

| Spec section | Task |
| --- | --- |
| Goal, Linux-only scope, dropped Axum/CLI/menus | Global Constraints, Task 6 README |
| Out-of-process host, bug #1393 | Task 3 |
| Manifest, summon, IPC, theme watch, window focus | Task 5 |
| Host argv, `exoff://`, `exoffBridge`, dialogs, watcher | Task 3 |
| Frontend port, React 19, bridge adapter, offline fonts | Task 4 |
| `@excalidraw/cli` 1.4.0, `bin/excalidraw` | Task 6 |
| On-disk format, atomic writes, assets warnings | Task 2 |
| Autosave, untitled gate, dirty conflict, own-write hash | Tasks 2, 3, 4 |
| Parent-directory watch, 150 ms coalesce, inode reattach | Task 3 `FileWatch` |
| Recent files, library, one-time migration | Tasks 2 and 4 |
| `colors.toml` keys, fallbacks, CSS mapping, preview toggle | Tasks 1 and 4 |
| Start screen, header, shortcuts | Task 4 |
| Error table: corrupt JSON, missing assets, crash cleanup, missing host | Tasks 3, 4, 5 |
| `make build`, `scripts/install.sh`, no symlinks, validate | Task 6 |
| Unit, CLI smoke, T490 E2E, `qmllint` | Tasks 1-6 |




