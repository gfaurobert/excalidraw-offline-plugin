# gfaurobert.excalidraw-offline — Omarchy QuickShell plugin design

Date: 2026-12-21
Status: Approved
Plugin id: `gfaurobert.excalidraw-offline`

## 1. Goal and scope

Port `excalidraw-offline-bin` into a native Arch Linux / Omarchy QuickShell plugin named `gfaurobert.excalidraw-offline`. The plugin lets a person and an AI agent collaborate on the same local `.excalidraw` files: the person draws in a desktop window, the agent writes the file and renders exports from the command line, and the open window follows those writes.

The product stays a thin wrapper around upstream `@excalidraw/excalidraw`. Drawing tools, element behavior, and the library UI remain upstream. This plugin owns local file open/save/autosave, sibling `assets/` images, live reload, Omarchy theming, and the Omarchy launch/IPC surface.

### In scope

- Linux on Omarchy only, targeting stock Omarchy Quickshell `0.3.2` (revision `2b4501a2`).
- Human editing of local `.excalidraw` files, including image attachments stored beside the drawing.
- Live sync when an agent or another process replaces the open file.
- Omarchy theme tokens applied live to open windows.
- Launch and control through `omarchy-shell` summon and an `excalidraw` IPC target.
- Official `@excalidraw/cli` for agent-side PNG/SVG render, frame/slide export, and Mermaid / node-edge diagram generation.
- A plugin tree that can be developed under `~/.config/omarchy/plugins/gfaurobert.excalidraw-offline` and later installed with `omarchy plugin add`.

### Out of scope

- macOS and Windows.
- The Tauri shell, the Rust Axum localhost server, and every `/api/*` HTTP route.
- The `excalidraw-offline` headless export CLI. Agent rendering uses `@excalidraw/cli`.
- In-app Skills, Runtime, Assets, and About menus, and the bundled skill installer.
- Excalidraw+ login, cloud scenes, comments, and `excalidraw mcp`.
- OS file associations and double-click open. Callers pass an absolute path.
- Real-time multiplayer, accounts, and network collaboration. Collaboration is the shared file plus live reload.
- Embedding `WebEngineView` inside the `omarchy-shell` process.
- Crash-recovery journals. Untitled work is prompted on Close, New, Open, and Quit; a saved path autosaves.

## 2. Architecture

Approved option: an Omarchy plugin that stays inside `omarchy-shell`, plus a separate Qt6 WebEngine host process for each canvas window.

### Why the WebEngine host runs out of process

Stock Omarchy Quickshell `0.3.2` (revision `2b4501a2`) constructs `QGuiApplication` with `argc = 0`. Creating a `WebEngineView` in that process hits upstream bug `quickshell-mirror/quickshell#1393`: Chromium aborts because the argument list is empty, and the abort kills the entire desktop shell (`SIGABRT`).

Running the WebEngine window in its own process:

- Works on stock Omarchy `0.3.2` today, with no Quickshell rebuild.
- Keeps Chromium memory and Chromium crashes out of the desktop shell.
- Releases all WebEngine memory when the window closes.
- Remains installable through `omarchy plugin add`, because the plugin itself is still QML loaded by `omarchy-shell`.

The host is a Qt application, not a second Quickshell instance. `omarchy-shell` stays the single Quickshell process.

### System diagram

```text
agent / keybind / terminal
        │
        │  omarchy-shell shell summon gfaurobert.excalidraw-offline '{"path":"/abs/file.excalidraw"}'
        │  omarchy-shell excalidraw open|new|reload|list
        ▼
┌───────────────────────────────────────────┐
│ omarchy-shell                             │
│  Service.qml  (keepLoaded service)        │
│   - theme FileView                        │
│   - window map                            │
│   - Process spawn / focus / crash cleanup │
│  Plugin.qml   (panel, summoned)           │
│   - open(payload) → service, then close   │
└───────────────────┬───────────────────────┘
                    │ argv + control socket
                    ▼
┌───────────────────────────────────────────┐
│ omarchy-excalidraw  (one process/window)  │
│  Qt6 WebEngine + HostWindow.qml           │
│  exoff:// scheme handler                  │
│  QWebChannel exoffBridge                  │
│  file watch, atomic I/O, dialogs, theme   │
└───────────────────┬───────────────────────┘
                    │ QWebChannel
                    ▼
┌───────────────────────────────────────────┐
│ frontend  React 19 + @excalidraw          │
│  start screen, header, canvas             │
└───────────────────────────────────────────┘

agent render path (no window required):
  bin/excalidraw → @excalidraw/cli → PNG / SVG / .excalidraw
```

### Unit 1 — Omarchy QuickShell plugin

Files: `manifest.json`, `Service.qml`, `Plugin.qml`, `ThemeParse.js`.

`manifest.json` uses `schemaVersion: 1`, `id: "gfaurobert.excalidraw-offline"`, and `kinds: ["panel", "service"]`. `keepLoaded` is `true` so the service, the theme watch, and the window map survive summons and plugin hot-reload.

Omarchy requires one entry point per declared kind:

| Kind | Entry point | Role |
| --- | --- | --- |
| `service` | `Service.qml` | Headless singleton. Owns theme watching, the window map, host processes, and the IPC target. |
| `panel` | `Plugin.qml` | Summon target. Receives the payload, asks the service to open or focus a window, then closes itself. It draws no QuickShell window. |

The visible canvas is the host process window. The panel exists so `omarchy-shell shell summon gfaurobert.excalidraw-offline` has a panel lifecycle to call.

Summon contract:

```bash
omarchy-shell shell summon gfaurobert.excalidraw-offline '{"path":"/abs/path/diagram.excalidraw"}'
omarchy-shell shell summon gfaurobert.excalidraw-offline ''
omarchy-shell shell summon gfaurobert.excalidraw-offline '{}'
```

An empty payload, `{}`, or a payload with no `path` opens the start screen. A payload `path` must be an absolute path. `Plugin.qml` implements `open(payloadJson)` and `close()`. After it hands the request to the service, it sets its opened state false and asks the shell to hide the panel, so a later summon is delivered again instead of being treated as an already-open panel.

Enabling the plugin loads `Service.qml`. `keepLoaded` keeps that service running, so the IPC target and the theme watch stay available before the first summon.

`Service.qml` watches `~/.local/state/omarchy/current/theme/colors.toml` with `FileView { watchChanges: true }`, parses the tokens with `ThemeParse.js`, and pushes the resolved theme to every running host. The host applies that resolved theme. It does not parse `colors.toml` itself.

The service spawns the host with Quickshell `Process` and tracks active windows by canonical file path. Summoning a path that is already open focuses that window and does not start a second process for the same file.

Third-party plugins may control only their own service. `Plugin.qml` talks to `Service.qml` through the shell-injected own-service facade. It does not reach into other plugins.

### Unit 2 — Out-of-process Qt6 WebEngine host

Directory: `host/`.

A thin C++ entrypoint plus `HostWindow.qml`, linked against the system `qt6-webengine`, `qt6-webchannel`, and `qt6-quick` packages and built with CMake. The entrypoint stays on the order of 150 lines. Scheme handling, the WebChannel bridge, atomic writes, hashing, and file watching live in small companion translation units so each piece stays reviewable. The host is a window process, not an application server.

Startup order, all before any page load:

1. Register the `exoff` URL scheme.
2. Call `QtWebEngineQuick::initialize()`.
3. Construct `QGuiApplication` with the real `argc` and `argv`.
4. Load `HostWindow.qml`.

The window is a normal resizable Hyprland window with `app_id` `omarchy-excalidraw`. It tiles or floats beside terminals and editors. It is not a layer-shell overlay.

The host serves the prebuilt frontend and the open drawing's image assets through a custom `QWebEngineUrlSchemeHandler`:

- `exoff://app/...` serves files from the plugin's `frontend/dist`.
- `exoff://asset/...` serves files from the sibling `assets/` directory of the drawing currently open in that window.

No TCP port is opened. The frontend never loads `file://` URLs, so Chromium `file://` CORS rules do not apply. The scheme is registered with `Syntax::Host`, `LocalScheme`, `SecureScheme`, and `CorsEnabled`. Both hosts `app` and `asset` use that scheme. Request paths are decoded, rejected if they contain `..` or escape the allowed root, and answered with the correct MIME type. Unknown paths fail the request.

A `QWebChannel` object named `exoffBridge` is the only frontend I/O path. It covers:

- Read and atomic write of `.excalidraw` JSON and sibling `assets/` files.
- Native Qt6 file dialogs: Open, Save As, Export PNG, Export SVG.
- `QFileSystemWatcher` inotify watching of the open file and its parent directory.
- Recent-file and library persistence.
- Live theme token injection.

Each host process owns one window and one document. Closing the window exits the process and frees WebEngine memory.

### Unit 3 — Excalidraw frontend

Directory: `frontend/`.

Ported from `gfaurobert/excalidraw-offline-bin/frontend` and upgraded to the latest compatible packages at implementation time: React 19, the latest `@excalidraw/excalidraw`, and the latest Vite, built with `pnpm`. As of this spec, the current published `@excalidraw/excalidraw` is `0.18.1`. The lockfile pins the exact versions chosen during implementation.

The old `fetch("/api/...")` client is replaced by a `QWebChannel` adapter over `exoffBridge`. The hard-coded light start screen and header are replaced by Omarchy CSS custom properties pushed from the host.

The frontend embeds upstream Excalidraw. It does not reimplement the editor. Excalidraw fonts and package assets ship inside `frontend/dist` and load from `exoff://app`, so open, edit, and save work with the network down.

### Unit 4 — Agent CLI

Directory: `cli/`, wrapper `bin/excalidraw`.

Official `@excalidraw/cli` version `1.4.0` is installed with `pnpm` inside the plugin. `bin/excalidraw` execs that pinned install. Agents use it for:

- PNG and SVG render of a `.excalidraw` file.
- Frame and slide export (`--all-frames` and per-frame output).
- Mermaid conversion (`excalidraw mermaid`).
- Node-edge diagram generation (`excalidraw diagram`).

The CLI requires Node.js 22 or newer and a local Chromium-family browser, which is how `@excalidraw/cli` renders. The plugin does not wrap Excalidraw+ account commands. Those commands remain available from the upstream binary and are outside this plugin's supported surface.

The GUI window is not required for CLI render. An agent can write a `.excalidraw` file, render it with `bin/excalidraw`, and, if a window has that file open, the window reloads through the file watcher.

## 3. Components and interfaces

### 3.1 Manifest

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

The installed folder name is `gfaurobert.excalidraw-offline`, matching the id.

### 3.2 Panel — `Plugin.qml`

Injected properties: `omarchyPath`, `shell`, `manifest`, and the own-service facade.

- `open(payloadJson)` parses the payload. Invalid JSON is treated as an empty payload and opens the start screen. A non-empty `path` that is not absolute is rejected: the service logs the error and opens nothing.
- The panel then calls the service and closes itself.
- `close()` hides the panel. It does not close host windows. Host windows are closed by the user or by the host's own Quit path.

### 3.3 Service — `Service.qml`

Responsibilities:

- Load and watch `colors.toml`.
- Resolve the host binary at `<pluginDir>/host/build/omarchy-excalidraw`.
- Maintain the window map.
- Spawn, focus, and reap host processes.
- Push theme updates.
- Register the IPC target.

Window map keys:

- Canonical absolute path, for a window that has a file.
- `start`, for the single start-screen window.
- `untitled:<pid>`, for a blank canvas that has no path yet.

Canonical path means `realpath` of an existing file, so two summons that differ only by symlink focus the same window. A path that does not exist is not canonicalized into a new file. The service returns an error and does not create the file. Agents write the file first, then open it.

Spawn rules, evaluated in order; the first matching row wins:

| Request | Map hit | Action |
| --- | --- | --- |
| Start screen | `start` present | Focus that window. |
| Start screen | `start` absent | Spawn host with no file argument. |
| Open path | canonical path present | Focus that window. |
| Open path | `start` present, file exists | Send `open` to the start-screen window. |
| Open path | file exists | Spawn host with `--file <canonical>`. |
| Open path | file missing | Log error. Do not spawn. Do not create the file. |
| `new()` | none | Spawn host with `--new`, which opens a blank untitled canvas. |

Focus sends a `focus` command on that host's control socket. The host raises and activates its window. If the socket is not connected yet, the service retries focus for up to 2 seconds, then logs and leaves the process running.

When a host reports that its document path changed (Save As, or opening a file from the start screen), the service rekeys the map. If the new canonical path is already owned by another window, the service focuses the existing window and tells the requesting host to keep its previous document. Two windows never write the same file.

### 3.4 IPC target `excalidraw`

`Service.qml` registers `IpcHandler` with target `excalidraw`. Every method returns a string. Success payloads are JSON. Failures are a JSON object `{"ok":false,"error":"..."}`.

| Method | Arguments | Result |
| --- | --- | --- |
| `open` | `path` | Opens or focuses the file. Returns `{"ok":true,"path":"<canonical>","focused":true\|false}`. `focused` is `true` when an existing window was focused, and `false` when a new host process was spawned. |
| `new` | none | Opens a blank untitled canvas in a new window. Returns `{"ok":true,"pid":<n>}`. |
| `reload` | `path` | Asks the window that has that canonical path open to reload from disk, using the same clean/dirty rules as an external write. Returns `{"ok":true}` or an error if no window has that path. |
| `list` | none | Returns `{"ok":true,"windows":[{"path":"<canonical>\|null","pid":<n>,"kind":"file\|start\|untitled"}]}`. |

Examples:

```bash
omarchy-shell excalidraw open /abs/path/diagram.excalidraw
omarchy-shell excalidraw new
omarchy-shell excalidraw reload /abs/path/diagram.excalidraw
omarchy-shell excalidraw list
```

Summon and `open` share the same service function, so both focus an existing window.

### 3.5 Host command line and control socket

```text
omarchy-excalidraw [--file <absolute-path>] [--new] --control-socket <path> --theme-file <path>
```

- No `--file` and no `--new`: start screen.
- `--file`: open that existing file. The host exits non-zero if the file is missing or cannot be read, after writing the reason to stderr. A readable file whose JSON is corrupt does not exit the host: the window stays on the start screen and shows the parse error.
- `--new`: blank untitled canvas.
- `--control-socket`: Unix socket path chosen by the service under `$XDG_RUNTIME_DIR/gfaurobert.excalidraw-offline/`. The host listens on that path. The service connects to it.
- `--theme-file`: JSON file of resolved theme tokens, also under that runtime directory. The host reads it at startup and whenever the service rewrites it.

The control socket carries newline-delimited JSON, one object per line. The service sends commands. The host sends events.

Commands:

| `cmd` | Fields | Effect |
| --- | --- | --- |
| `focus` | none | Raise and activate the window. |
| `reload` | none | Reload the current file with the clean/dirty rules. |
| `theme` | none | Re-read `--theme-file` and apply it. |
| `open` | `path` | Open another file in this window, after the unsaved-changes gate. |

Events:

| `event` | Fields | Effect on the service |
| --- | --- | --- |
| `ready` | `pid`, `path` or null, `kind` | Insert or update the window map. |
| `pathChanged` | `path` or null | Rekey the window map. |
| `closed` | `pid` | Remove the map entry. |

The socket is local to the user runtime directory, mode `0600`. It is not a TCP port. If the host exits, the service sees `Process` exit, removes the map entry, deletes the socket path, and logs captured stderr.

### 3.6 `exoffBridge` (QWebChannel)

The frontend adapter calls these slots. Each slot returns a JSON string.

| Slot | Purpose |
| --- | --- |
| `readScene(path)` | Parse the `.excalidraw` file, rehydrate sibling assets into data URLs, return `{ok, path, elements, appState, files, warnings}`. Missing assets add warnings and are omitted from `files`. Corrupt JSON returns `{ok:false, error}`. On an external reload or `Ctrl+R`, the frontend keeps the current canvas. On the initial open of a file, the frontend shows the error and does not mount an empty scene over that path. |
| `writeScene(path, sceneJson)` | Serialize, strip `collaborators`, write assets, atomically replace the `.excalidraw` file, record the SHA-256 of the bytes written, and return `{ok, sha256}`. |
| `pickOpen()` | Native Qt6 open dialog filtered to `*.excalidraw`. |
| `pickSave(suggestedPath)` | Native Qt6 save dialog. |
| `pickExport(suggestedPath, format)` | Native Qt6 save dialog for `png` or `svg`. |
| `writeExport(path, base64, format)` | Write the exported bytes to the path chosen in the save dialog. |
| `confirmUnsaved(filename)` | Native Save / Don't Save / Cancel prompt. Returns `save`, `discard`, or `cancel`. `discard` is the Don't Save choice. |
| `listRecent()` | Return the stored recent entries. Missing paths stay in the list until the user picks one. |
| `touchRecent(path)` | Record a successful open or save. |
| `removeRecent(path)` | Drop one recent path. |
| `readLibrary()` | Return the persisted library JSON, or an empty library. |
| `writeLibrary(libraryJson)` | Atomically persist the library. |
| `setWindowTitle(title)` | Set the Hyprland window title. |
| `log(level, message)` | Write a line to host stderr. |
| `closeWindow()` | Close after the frontend has finished its unsaved gate. |
| `ready()` | Frontend finished loading. Host emits `ready` on the control socket. |

Signals from the bridge to the frontend:

| Signal | Payload | When |
| --- | --- | --- |
| `themeChanged` | resolved theme JSON | Startup and every theme push. |
| `fileChanged` | `{path, sha256}` | Watcher saw a disk change whose hash differs from the last write by this window. |
| `assetChanged` | `{path}` | A watched file under the sibling `assets/` directory changed. |
| `controlCommand` | `{cmd, path}` | Service asked this window to reload or open. |

### 3.7 Frontend adapter

`frontend/src/bridge/exoff-bridge.ts` is the only module that touches `qt.webChannelTransport`. UI code calls the adapter. The adapter replaces the old HTTP routes one for one: read, write, pickers, recent list, unsaved prompt, export write, and logging. Polling `/api/poll` goes away. Menu commands become in-window shortcuts and header actions, delivered inside the page.

## 4. Directory layout

The repository root is the plugin root. `manifest.json` sits at the root so the tree can be placed at `~/.config/omarchy/plugins/gfaurobert.excalidraw-offline`.

```text
manifest.json
Plugin.qml
Service.qml
ThemeParse.js
bin/excalidraw
host/
  CMakeLists.txt
  src/main.cpp
  src/scheme_handler.cpp
  src/scheme_handler.h
  src/bridge.cpp
  src/bridge.h
  src/scene_io.cpp
  src/scene_io.h
  src/file_watch.cpp
  src/file_watch.h
  src/theme_apply.cpp
  src/theme_apply.h
  qml/HostWindow.qml
frontend/
  package.json
  pnpm-lock.yaml
  src/
  dist/                  # build output, produced by pnpm build
cli/
  package.json
  pnpm-lock.yaml
tests/
  test_scene_io.cpp
  test_own_write.cpp
  test_theme_parse.js
  test_recent_migration.cpp
  fixtures/
scripts/install.sh
Makefile
docs/superpowers/specs/2026-12-21-excalidraw-omarchy-plugin-design.md
```

`frontend/node_modules` and `cli/node_modules` are build-time only. They are not part of the runtime plugin tree, because pnpm creates symlinks and Omarchy rejects a plugin folder that contains symlinks. The CLI runtime is a symlink-free tree under `cli/runtime/`, produced by the build. `bin/excalidraw` runs `node` against `cli/runtime`.

Runtime user data, outside the plugin tree:

| Path | Contents |
| --- | --- |
| `~/.config/gfaurobert.excalidraw-offline/recent.json` | Up to 10 recent absolute paths. |
| `~/.config/gfaurobert.excalidraw-offline/library.excalidrawlib` | Persisted Excalidraw library. |
| `~/.config/gfaurobert.excalidraw-offline/migrated` | Marker written after the one-time import from `~/.config/excalidraw-offline/`. |
| `$XDG_RUNTIME_DIR/gfaurobert.excalidraw-offline/` | Control sockets and the resolved theme JSON. Cleared as processes exit. |

## 5. Data flow, file I/O, live agent sync, and persistence

### 5.1 On-disk drawing format

A drawing is a pretty-printed JSON file plus an optional sibling folder:

```text
diagram.excalidraw
assets/
  <fileId>.png
```

The JSON object written by this plugin contains:

- `type`: `"excalidraw"`
- `version`: `2`
- `source`: `"gfaurobert.excalidraw-offline"`
- `elements`
- `appState`, with `collaborators` removed
- `files`, where each entry stores `id`, `mimeType`, `path` (`assets/<fileId>.<ext>`), and `created`. Embedded `dataURL` values are not written into the `.excalidraw` file.

The file ends with a single trailing newline. Image bytes live only in `assets/`. On read, the host loads each referenced asset and returns a data URL to the frontend. A missing or unreadable asset adds a warning, skips that image entry, and still loads the drawing. Excalidraw shows its empty image placeholder for the skipped entry.

Files written by upstream Excalidraw or by `excalidraw-offline-bin` remain readable: embedded `dataURL` entries are accepted, and a missing `assets/` file is a warning rather than a failed open.

Accepted image extensions are `png`, `jpg`, `jpeg`, `gif`, `webp`, and `svg`. Any other MIME type is stored as `.bin`.

### 5.2 Atomic writes

Every `.excalidraw` write, library write, and recent-file write uses the same sequence:

1. Write the full contents to a temporary file in the same directory as the destination. The temporary name is `.<basename>.<pid>.tmp`.
2. Flush and `fsync` the temporary file.
3. `rename` the temporary file over the destination. Rename on the same filesystem replaces the destination atomically.
4. `fsync` the directory.

Asset bytes use the same sequence into `assets/`. The `assets/` directory is created when the first image is saved. A failed write leaves the previous destination file in place and returns an error to the frontend. The canvas stays dirty.

### 5.3 Autosave and untitled drawings

Autosave runs only after the drawing has a path. Human edits schedule a write 1.5 seconds after the last change. A further edit inside that window resets the timer. Autosave does not run while a native dialog is open, while a reload is in progress, or while a dirty-conflict prompt is unresolved.

A drawing with no path stays in memory. Close, New, Open, and Quit show Save / Don't Save / Cancel when that untitled drawing has edits. Save opens the Save As dialog. Cancel aborts the Close, New, Open, or Quit. Don't Save continues and drops the in-memory edits.

A drawing that already has a path flushes a pending autosave before Close, New, Open, or Quit. If that flush fails, the action stops and the header shows the error. Reload does not flush first: a dirty canvas shows the conflict prompt in section 5.6, so Reload cannot silently overwrite an external edit.

Before an autosave writes, the host hashes the file currently on disk. If that hash differs from the last-written hash, the autosave does not write. The host runs the external-change path in section 5.6 instead. This keeps a pending autosave from overwriting an agent write that landed during the debounce window.

`Ctrl+W` returns the window to the start screen. The service rekeys that window to `start` and the host stops watching the previous file. If another start-screen window is already open, the service focuses that window and the current window closes after the unsaved gate. `Ctrl+Q` and the window close button quit the host process.

### 5.4 Live agent sync

`QFileSystemWatcher` watches both the open `.excalidraw` file and its parent directory. Watching the parent is required because an atomic rename replaces the inode: a watch attached only to the old inode misses the replacement. When the parent directory reports a change to the drawing's filename, the host re-reads the file and re-attaches the file watch to the new inode.

The host also watches the sibling `assets/` directory while a drawing is open, and attaches that watch when the directory appears. An asset change reloads image data URLs for the open drawing and leaves the viewport where it is. Asset reload does not by itself mark the drawing dirty.

Watcher events are coalesced for 150 ms so one rename produces one reload decision.

### 5.5 Own-write suppression

Before writing, the host computes the SHA-256 of the exact bytes it will write. After a successful rename, that hash becomes the window's last-written hash. A watcher event whose on-disk bytes hash to the last-written hash is ignored. The window does not reload its own autosave.

The last-written hash is also updated after a successful load, using the bytes that were read. A later external write with different bytes is treated as an external change.

### 5.6 Clean reload, dirty conflict, and manual reload

When the watcher reports an external change:

- If the canvas is clean, the host reloads the file in place and preserves viewport pan and zoom. The initial open of a file scrolls to content. A live reload does not scroll to content.
- If the canvas is dirty, the header shows a non-blocking prompt with three actions: **Reload & discard**, **Keep mine & save**, and **Cancel**. The canvas stays editable behind the prompt. Autosave stays paused until the prompt is resolved.

Prompt actions:

| Action | Result |
| --- | --- |
| Reload & discard | Load the disk file, clear the dirty flag, restore the previous pan and zoom, dismiss the prompt. |
| Keep mine & save | Atomically write the current canvas over the disk file, clear the dirty flag, dismiss the prompt. |
| Cancel | Dismiss the prompt, keep the canvas dirty, and leave autosave paused. The header keeps a conflict indicator. Autosave resumes only after an explicit Save (`Ctrl+S`) or a successful Reload. |

`Ctrl+R` and the header Reload button are always available while a file is open. On a clean canvas they reload immediately. On a dirty canvas they show the same three-action prompt. Reload on the start screen does nothing.

If a second external write arrives while the prompt is open, the prompt stays up and the pending disk hash is updated to the latest bytes. The user's choice applies to that latest disk content.

### 5.7 Recent files and library

`recent.json` shape:

```json
{
  "version": 1,
  "paths": ["/abs/path/diagram.excalidraw"]
}
```

The list holds at most 10 paths, most recent first. A successful open or save moves that path to the front. Missing paths are pruned when the user picks them: the pick removes that entry, shows a non-blocking status message, and does not open a window. A missing or corrupt `recent.json` is treated as an empty list and is rewritten on the next successful touch.

The library is stored as `library.excalidrawlib` in the Excalidraw library file format. The frontend writes it when the library changes. A missing library file opens an empty library.

### 5.8 One-time migration

The host runs migration on its first start, before it reads recent files or the library. If `~/.config/gfaurobert.excalidraw-offline/migrated` does not exist:

- If `recent.json` does not already exist in the new config directory and `~/.config/excalidraw-offline/recent.json` exists, import it, keep at most 10 paths, and drop paths that do not exist.
- If `library.excalidrawlib` does not already exist in the new config directory and `~/.config/excalidraw-offline/library.excalidrawlib` exists, copy it.
- Write the `migrated` marker even when neither source file exists, so the import runs once.

Migration never overwrites a file that already exists in `~/.config/gfaurobert.excalidraw-offline/`. The old `~/.config/excalidraw-offline/` files are left in place.

### 5.9 End-to-end flows

Open from summon:

```text
summon {path}
  → Plugin.qml open()
  → Service canonicalizes and looks up the window map
  → existing window for that path: focus
  → otherwise, if a start-screen window is open: send open to that window
  → otherwise: spawn host --file
  → host reads scene + assets
  → frontend mounts Excalidraw and scrolls to content
  → host watches file, parent directory, and assets/
```

Human edit:

```text
canvas change
  → dirty flag, header shows *
  → 1.5s debounce
  → writeScene
  → assets written, JSON atomically renamed
  → last-written SHA-256 stored
  → watcher event ignored because the hash matches
```

Agent edit while the window is clean:

```text
agent atomic-writes the .excalidraw file
  → parent-directory watch fires
  → hash differs from last-written hash
  → canvas is clean
  → reload in place, pan and zoom preserved
```

Agent edit while the window is dirty:

```text
external hash differs and canvas is dirty
  → non-blocking prompt
  → Reload & discard | Keep mine & save | Cancel
```

## 6. Omarchy theming and UI chrome

### 6.1 Theme source

The service reads `~/.local/state/omarchy/current/theme/colors.toml` and watches it with `FileView { watchChanges: true }`. A theme switch rewrites that file. The service reparses it and pushes the new tokens to every open host.

Keys consumed:

| Key | Use |
| --- | --- |
| `mode` | `dark` or `light`. Selects Excalidraw's `theme` and the chrome palette direction. |
| `background` | Start screen, header, and default canvas background. |
| `dark_background` | Recessed header and start-screen surfaces. |
| `darker_background` | Window backdrop behind the start screen. |
| `foreground` | Primary text. |
| `accent` | Primary actions, focus, and Excalidraw `--color-primary`. |
| `selection` | Selected recent-row background. |
| `muted` | Secondary text, shortcuts, and dividers. |

If `mode` is missing, the parser uses legacy `theme_type`, then treats the theme as `dark`. A missing color key uses the fallback below. A value that is not `#RRGGBB` is ignored and the fallback for that key is used.

Fallback tokens, used when the file is missing or a key is unusable:

```text
mode = dark
background = #1a1b26
dark_background = #13141c
darker_background = #0e0e14
foreground = #a9b1d6
accent = #7aa2f7
selection = #292e42
muted = #414868
```

The last successfully parsed theme is kept if a later read fails. The fallback is used only when no successful parse has happened yet.

### 6.2 Token mapping

The start screen and thin header are frontend UI. They use the pushed Omarchy tokens for the same roles the shell uses through `qs.Commons` and `Style`: header background `dark_background`, header text `foreground`, dirty marker and primary actions `accent`, secondary labels `muted`. Plugin QML does not draw the canvas. If plugin QML needs shell styling, it imports `qs.Commons as Commons` and uses `Style`.

Excalidraw receives:

- `theme`: `light` when `mode` is `light`, otherwise `dark`, unless the per-window preview override is active.
- CSS custom properties on the document root:
  - `--color-primary`: `accent`
  - `--excalidraw-surface`: `dark_background`
  - `--excalidraw-canvas`: `background`
  - `--excalidraw-text`: `foreground`
  - `--excalidraw-muted`: `muted`
  - `--excalidraw-selection`: `selection`

A live theme change updates these properties and the Excalidraw `theme` prop without reloading the drawing. The visible canvas background follows `--excalidraw-canvas`. The theme change does not rewrite `viewBackgroundColor` in the document and does not mark the drawing dirty.

### 6.3 Theme preview toggle

The header has a light/dark preview toggle. It overrides Excalidraw's `theme` for that window only, so the user can check how an export will look. The override is not written to `colors.toml` and is not shared with other windows. It lasts until the user toggles it again or the window closes. A live Omarchy theme change clears the override and applies the new desktop theme.

PNG and SVG export use the theme currently shown in the window, including an active preview override.

### 6.4 UI chrome to keep

Start screen, shown when the host launches with no file:

- New
- Open
- Recent, up to 10 entries

Thin header, shown with the canvas:

- Filename, or `Untitled`
- `*` when the canvas is dirty
- Live-sync status: `Synced`, `Reloading`, `Conflict`, or `Parse error`
- Reload
- Theme preview toggle

Shortcuts:

| Shortcut | Action |
| --- | --- |
| `Ctrl+N` | New drawing, after the unsaved gate. |
| `Ctrl+O` | Open, after the unsaved gate, via the native Qt6 dialog. |
| `Ctrl+S` | Save. Untitled drawings use Save As. |
| `Ctrl+Shift+S` | Save As, via the native Qt6 dialog. |
| `Ctrl+R` | Reload from disk. |
| `Ctrl+W` | Close the drawing and return to the start screen, after the unsaved gate. |
| `Ctrl+Q` | Quit the window, after the unsaved gate. |
| `Ctrl+Shift+E` | Open Excalidraw's export dialog. Confirming PNG or SVG opens the native Qt6 save dialog, then writes the file. |

Library items persist across restarts through `library.excalidrawlib`.

There is no native menu bar and no Skills, Runtime, Assets, or About menu.

## 7. Error handling and resilience

| Failure | Behavior |
| --- | --- |
| Invalid or corrupt JSON on external reload | Keep the current canvas, selection, pan, and zoom. Show a non-blocking parse-error banner. Clear the banner automatically when a later write produces valid JSON, then apply the normal clean or dirty reload rule. |
| Invalid or corrupt JSON on initial open | Do not mount an empty scene and do not rewrite the file. Show the error and stay on the start screen. The service maps that window as `start`. A later summon of the same path sends `open` to that start window when one is already mapped, and otherwise spawns a window. |
| Missing `assets/` file | Warn non-blockingly, skip that image entry, and load the rest of the drawing. |
| Asset path escapes the drawing directory | Treat it as missing. Do not read outside the drawing's directory. |
| Save or autosave fails | Keep the canvas dirty, show the error in the header, and leave the previous file on disk. |
| Summon path is relative, missing, or unreadable | Do not spawn a window. Log the error. IPC returns `{"ok":false,"error":"..."}`. |
| Host binary missing or not executable | Do not crash the shell. Log the path and tell the user to run the build. |
| Host process crash or non-zero exit | The service detects `Process` exit, removes that window from the map, deletes its socket, and logs stderr. A later summon starts a fresh process. |
| Control socket fails after spawn | Log the error, leave the window running, and retry focus once the socket connects. If the process exits, the crash path above runs. |
| `colors.toml` unreadable | Keep the last good theme, or the fallback theme if none has loaded. |
| Recent or library file corrupt | Treat recent files as empty, or the library as empty, and rewrite on the next successful save. |
| Second window tries to take a path already open | Focus the existing window. The requesting window keeps its current document. |
| `@excalidraw/cli` missing or Node older than 22 | `bin/excalidraw` exits non-zero with a message that names the missing dependency. The GUI is unaffected. |

The shell process never loads WebEngine. A host crash cannot take down the bar, the plugin service, or other windows. Each drawing window is a separate host process, so one crashed window does not close the others.

Parse errors and missing assets never replace the in-memory scene with a partial document.

## 8. Packaging and build

### 8.1 Dependencies

Build and runtime on Arch / Omarchy:

- `qt6-base`, `qt6-declarative`, `qt6-webengine`, `qt6-webchannel`
- `cmake` and a C++ compiler
- `nodejs` 22 or newer, and `pnpm`
- A Chromium-family browser for `@excalidraw/cli` render
- Omarchy with `omarchy-shell` and Hyprland

The plugin does not vendor Qt or Chromium.

### 8.2 Build

One command builds everything:

```bash
make build
```

`make build` runs:

1. `cmake` and the C++ build, producing `host/build/omarchy-excalidraw`.
2. `pnpm build` in `frontend/`, producing `frontend/dist`.
3. `pnpm` install of `@excalidraw/cli@1.4.0` in `cli/`, then a symlink-free runtime copy in `cli/runtime/`.
4. `chmod +x bin/excalidraw`.

`scripts/install.sh` runs `make build`, then places the plugin at `~/.config/omarchy/plugins/gfaurobert.excalidraw-offline`.

Development placement: the repository root is the plugin root, so the built tree can sit at `~/.config/omarchy/plugins/gfaurobert.excalidraw-offline`. `scripts/install.sh --dev` copies the built tree to that plugin path when the checkout lives elsewhere. When the checkout is already that plugin path, the script builds in place and does not copy the tree onto itself. `node_modules` stays out of the installed tree. Omarchy rejects symlinks inside a plugin folder, so the supported development install is the copied or in-place built tree. After install, `omarchy-shell shell rescanPlugins` and `omarchy plugin enable gfaurobert.excalidraw-offline` load it.

Later distribution install:

```bash
omarchy plugin add <git-url> --enable
```

`omarchy plugin add` clones the repository. It does not compile the host. After adding the plugin, the user runs `scripts/install.sh` from the cloned plugin directory to build the host, the frontend, and the CLI. The plugin README documents that step. Until the build has run, summon logs that the host binary is missing and the shell keeps running.

The installed tree must pass:

```bash
omarchy plugin validate ~/.config/omarchy/plugins/gfaurobert.excalidraw-offline
```

That check requires the manifest fields, existing entry points, and no symlinks inside the folder.

### 8.3 What the build does not do

The build does not install a system package, does not write Hyprland bindings, and does not publish a web app. Keybindings are left to the user. A documented example summons the plugin:

```lua
o.bind("SUPER + D", "Excalidraw", hl.dsp.exec_cmd("omarchy-shell shell summon gfaurobert.excalidraw-offline ''"))
```

## 9. Testing and verification

### 9.1 Unit tests

These run without a display and without Omarchy:

| Test | Asserts |
| --- | --- |
| Atomic write | A successful write replaces the destination; a failed write leaves the previous bytes; the temporary file does not remain after success. |
| SHA-256 own-write suppression | Bytes written by the host are ignored by the watcher decision; different bytes are reported as an external change. |
| `colors.toml` parser | Reads `mode`, `background`, `dark_background`, `darker_background`, `foreground`, `accent`, `selection`, and `muted`; applies fallbacks for missing or invalid keys; maps `mode` to Excalidraw `light` or `dark`. |
| Recent and library migration | Imports from `~/.config/excalidraw-offline/` only when the destination file is absent; caps recent paths at 10; drops missing recent paths; writes the migration marker once; leaves the old files in place. |
| Scene read | Missing assets warn and are skipped; corrupt JSON returns an error and does not produce a partial scene. |
| Path confinement | `exoff://asset` and asset reads reject `..` and paths outside the drawing directory. |

Host unit tests, including atomic writes, own-write suppression, scene read, path confinement, and recent/library migration, are C++ tests built by CMake. The `colors.toml` parser test runs with Node against `ThemeParse.js`, which is the only parser. The host applies the resolved JSON and does not reparse `colors.toml`.

### 9.2 CLI smoke tests

Using the plugin's `bin/excalidraw` and fixture drawings:

- Render a fixture to PNG and confirm the output file is a non-empty PNG.
- Render the same fixture to SVG and confirm the output contains an `<svg` root.
- Convert a small Mermaid flowchart to `.excalidraw` and confirm the file parses as JSON with `type` `excalidraw`.

These tests need Node 22+ and a local browser. They do not open the GUI.

### 9.3 Live E2E on the T490

Run on the Omarchy ThinkPad T490 against stock Quickshell `0.3.2`:

1. Autosave: open a file, draw, wait past 1.5 seconds, and confirm the file on disk changed and the header dirty marker cleared.
2. Agent external write, clean canvas: replace the open file with a different valid drawing via atomic rename. The window reloads in place and keeps pan and zoom.
3. Agent external write, dirty canvas: edit the canvas so it is dirty, then replace the file. The non-blocking prompt appears. **Reload & discard** loads the disk file. Repeat and choose **Keep mine & save**; the disk file then matches the canvas. Repeat and choose **Cancel**; the canvas stays dirty and autosave does not overwrite the disk file.
4. Live Omarchy theme switch: change the Omarchy theme while a window is open. The start screen or header colors and the Excalidraw theme update without restarting the window.
5. IPC summon and focus: `omarchy-shell shell summon gfaurobert.excalidraw-offline '{"path":"..."}'` opens the file. Summoning the same path again focuses the existing window and `omarchy-shell excalidraw list` still shows one entry for that path. An empty summon opens the start screen.
6. Host crash isolation: kill the host process. The shell and bar stay up. Summoning the same file opens a new window.
7. Corrupt external write: write invalid JSON over a clean open file. The canvas stays intact and the parse-error banner appears. Writing valid JSON clears the banner and reloads.

### 9.4 Plugin checks

```bash
omarchy plugin validate ~/.config/omarchy/plugins/gfaurobert.excalidraw-offline
qmllint -I "$OMARCHY_PATH/shell" Plugin.qml Service.qml
```

Both commands must succeed on the installed tree.

## 10. Decisions locked by this spec

These points were open in the approved outline. This spec fixes them so implementation does not have to guess.

- `Service.qml` is the service entry point. `Plugin.qml` is the panel entry point. Both kinds are required by the manifest.
- The panel is a summon shim. The host process owns the visible window.
- One host process owns one window. The service focuses an existing window when the canonical path is already open.
- Plugin-to-host control uses a user-only Unix socket and a theme JSON file under `$XDG_RUNTIME_DIR/gfaurobert.excalidraw-offline/`. No TCP port is used.
- A missing open path is an error. The plugin does not create the file.
- `Ctrl+W` returns to the start screen. `Ctrl+Q` quits the host process.
- After **Cancel** on a dirty conflict, autosave stays paused until explicit Save or Reload.
- Live reload preserves pan and zoom. The first open scrolls to content.
- The repository root is the plugin root. The supported development install copies the built tree into the Omarchy plugins directory, or builds in place when the checkout already is that directory, and keeps `node_modules` out of that tree.
- `ThemeParse.js` is the only `colors.toml` parser. The host applies resolved theme JSON.
- Recent paths that no longer exist are pruned when the user picks them.
- A theme change updates the window chrome and does not mark the drawing dirty.
- Reload on a dirty canvas shows the conflict prompt and does not autosave first.
- `@excalidraw/cli` is pinned to `1.4.0`. Frontend package versions are the latest compatible releases at implementation time and are pinned in the lockfile.
