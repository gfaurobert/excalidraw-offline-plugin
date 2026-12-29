<p align="center">
  <img src="assets/icon.png" width="96" alt="Excalidraw Offline icon">
</p>

<h1 align="center">Excalidraw Offline for Omarchy</h1>

<p align="center">A fully offline Excalidraw desktop window for <a href="https://omarchy.org">Omarchy</a> that live-reloads <code>.excalidraw</code> files as you — or your AI agent — edit them.</p>

<p align="center">
  <img src="docs/screenshots/canvas-dark.png" width="49%" alt="Dark theme canvas">
  <img src="docs/screenshots/canvas-light.png" width="49%" alt="Light theme canvas">
</p>
<p align="center">
  <img src="docs/screenshots/palette-dark.png" width="49%" alt="Command palette (Ctrl+K)">
  <img src="docs/screenshots/start-dark.png" width="49%" alt="Start screen with recent files">
</p>

## Features

- **100% offline** — Excalidraw and all its fonts are bundled; no network needed.
- **Native host** — a small Qt6 WebEngine window launched by Omarchy's QuickShell, one window per file.
- **Omarchy theme sync** — follows your current Omarchy theme; `Ctrl+T` flips the canvas between dark and light.
- **Live reload** — external writes to the open file (or its `assets/` folder) reload instantly; unsaved local edits trigger a conflict banner instead of being overwritten.
- **`assets/` sidecar images** — embedded images live next to the drawing instead of bloating the JSON.
- **Command palette** — `Ctrl+K` for every action and shortcut.
- **AI agent skill installer** — installs the `excalidraw-sketching` skill for Grok Build, Grok, `.agents/skills` (Codex, Copilot, Gemini, OpenCode), Claude Code, Kiro, and Cline.
- **Bundled `@excalidraw/cli`** — render PNG/SVG, validate files, and convert Mermaid or JSON diagrams, headless.
- **Omarchy IPC** — open, create, reload, and list drawings from scripts.

## Installation

Add and enable the plugin in one command:

```bash
omarchy plugin add https://github.com/gfaurobert/excalidraw-offline-plugin.git --enable
```

**Excalidraw Offline** shows up in your app launcher a few seconds later. See [Launch](#launch) for how to open it.

On first launch — and automatically after `omarchy plugin update` — a floating terminal opens to finish setup:

1. Installs `qt6-webengine` via `omarchy-pkg-add` if it is not already present (the rest of the runtime ships with Omarchy).
2. Downloads the prebuilt x86_64 release tarball matching your installed commit, verifies its SHA-256 checksum, and opens Excalidraw Offline immediately.
3. If no prebuilt release is available (or if local Qt6 libraries differ), it automatically falls back to building locally with `make build` and `pnpm` via `mise`.
4. Registers the **Excalidraw Offline** app launcher entry (`~/.local/share/applications/omarchy-excalidraw.desktop`) and `.excalidraw` file association.

Requires Omarchy (Arch Linux x86_64) with `omarchy-shell`, Hyprland, and Quickshell 0.3.2+.

### Manual / local build

If you prefer to build from source yourself (or set `EXOFF_FORCE_LOCAL_BUILD=1`):

```bash
omarchy-pkg-add qt6-webengine
mise use -g pnpm
cd ~/.config/omarchy/plugins/gfaurobert.excalidraw-offline
scripts/install.sh          # builds the Qt host, frontend, and bundled CLI
```

## Launch

Open the app launcher with `Super+Space` and type **Excalidraw**. The launcher entry is registered automatically when the plugin is enabled, no shell restart needed.

You can also start it from a terminal, which is also the quickest way to finish the one-time setup:

```bash
~/.config/omarchy/plugins/gfaurobert.excalidraw-offline/scripts/launch.sh [drawing.excalidraw]
```

On a fresh install this registers the launcher entry and file association, runs the first-time setup (see above) in your terminal, and then opens Excalidraw Offline. Later runs just open the app or the given drawing.

### Optional: keybinding

The plugin never touches your Hyprland bindings. To bind a key, pick one that is free on your setup (check with `omarchy menu keybindings --print`) and add this to `~/.config/hypr/bindings.lua`, replacing `SUPER + ALT + E` with your key:

```lua
o.bind("SUPER + ALT + E", "Excalidraw Offline", os.getenv("HOME") .. "/.config/omarchy/plugins/gfaurobert.excalidraw-offline/scripts/launch.sh")
```

Hyprland picks the change up when you save the file (or run "hyprctl reload"). To bind a key that Omarchy already uses, unbind it first with `hl.unbind("SUPER + ALT + E")`.

## Dependencies

- **Omarchy** (Arch Linux, x86_64) with Hyprland and Quickshell 0.3.2+.
- **qt6-webengine**: installed on first launch through `omarchy-pkg-add` if it is missing.
- **Prebuilt release**: the first launch downloads the prebuilt app for your installed commit from this repo's GitHub releases and verifies its SHA-256 checksum. Needs `curl` and network access once; the app is fully offline after that.
- **Local build fallback** (only if no prebuilt is available): `cmake`, `base-devel`, `qt6-base`, `qt6-declarative`, `qt6-webchannel`, `nodejs` and `pnpm` (via `mise`).
- **Bundled**: Excalidraw, its fonts, and a pinned `@excalidraw/cli` (needs Node.js 22+ for the CLI only).

Files written outside the plugin folder: the launcher entry (`~/.local/share/applications/omarchy-excalidraw.desktop`), its icon, a `.excalidraw` MIME type (`~/.local/share/mime/packages/omarchy-excalidraw.xml`), and your recent files and library in `~/.config/gfaurobert.excalidraw-offline`. The plugin sets no keybindings and does not edit your Hyprland or Omarchy configuration. The AI skill is only copied into an agent folder when you choose that in the app (see below).

## Removal

```bash
omarchy plugin remove gfaurobert.excalidraw-offline
```

That disables the plugin and deletes its folder. To also clean up what the setup wrote outside it:

```bash
rm -f ~/.local/share/applications/omarchy-excalidraw.desktop \
      ~/.local/share/icons/hicolor/128x128/apps/omarchy-excalidraw.png \
      ~/.local/share/mime/packages/omarchy-excalidraw.xml
update-desktop-database ~/.local/share/applications
update-mime-database ~/.local/share/mime
rm -rf ~/.config/gfaurobert.excalidraw-offline    # optional: recent files and library
```

Your drawings are never touched. If you installed the AI skill, delete the `excalidraw-sketching` folder from the agent skills folder(s) you chose. `qt6-webengine` is left installed because other packages may need it.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+K` | Command palette |
| `Ctrl+T` | Toggle dark / light canvas |
| `Ctrl+N` | New canvas |
| `Ctrl+O` | Open file… |
| `Ctrl+S` | Save |
| `Ctrl+Shift+S` | Save as… |
| `Ctrl+Shift+E` | Export image (PNG / SVG)… |
| `Ctrl+R` | Reload from disk |
| `Ctrl+W` | Back to start screen |
| `Ctrl+Q` | Close window |

All regular Excalidraw shortcuts work as usual.

## Omarchy IPC

```bash
omarchy-shell excalidraw open ~/Notes/diagram.excalidraw   # open (or focus) a file
omarchy-shell excalidraw new                               # new untitled canvas
omarchy-shell excalidraw reload ~/Notes/diagram.excalidraw # force reload from disk
omarchy-shell excalidraw list                              # open windows as JSON

omarchy-shell shell summon gfaurobert.excalidraw-offline ''                          # start screen
omarchy-shell shell summon gfaurobert.excalidraw-offline '{"path":"/abs/path/diagram.excalidraw"}'
```

Paths must point to an existing file; the plugin does not create it.

## Bundled CLI

`bin/excalidraw` wraps a pinned `@excalidraw/cli` and works without the GUI:

```bash
EXC=~/.config/omarchy/plugins/gfaurobert.excalidraw-offline/bin/excalidraw

$EXC render drawing.excalidraw --out drawing.png      # or .svg
$EXC render deck.excalidraw --all-frames --out slides/
$EXC check drawing.excalidraw                          # find layout problems
$EXC mermaid flow.mmd --out flow.excalidraw            # Mermaid → Excalidraw
$EXC diagram diagram.json --out diagram.excalidraw     # JSON spec → Excalidraw
```

## AI Agent Skill

Open `Ctrl+K` → **Skills — Install excalidraw-sketching** to copy the bundled skill into your agent's skills folder — globally, per project, or to a custom directory. Supported targets:

- Grok Build (`.cursor/skills`)
- Grok (`.grok/skills`)
- `.agents/skills` (Codex, Copilot, Gemini, OpenCode)
- Claude Code (`.claude/skills`)
- Kiro (`.kiro/skills`)
- Cline (`.cline/skills`)

The skill teaches agents to write clean `.excalidraw` files, render them with the bundled CLI, and open them in this window — which then follows every write live.

## Development

```bash
make build   # host + frontend + CLI runtime
make test    # unit tests, host tests, CLI smoke test
scripts/install.sh --dev   # sync a checkout into ~/.config/omarchy/plugins
```

## License

[MIT](LICENSE) © Gregor Faurobert.

The prebuilt app bundles [Excalidraw](https://github.com/excalidraw/excalidraw) (MIT, © Excalidraw contributors), the fonts it ships, and `@excalidraw/cli` (MIT), each under its own license.

Built on [Excalidraw](https://github.com/excalidraw/excalidraw) (MIT) and [`@excalidraw/cli`](https://www.npmjs.com/package/@excalidraw/cli). Not affiliated with the Excalidraw team.

## Live drawing

Use `bin/excalidraw draw-sketch` to compile a compact vector sketch and animate it as editable freehand strokes. Use `bin/excalidraw trace-image` to trace a line-art image offline. See [Live drawing](docs/live-drawing.md).
