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

Install the dependencies (Arch / Omarchy):

```bash
sudo pacman -S --needed qt6-base qt6-declarative qt6-webengine qt6-webchannel cmake base-devel chromium
mise use -g node@22 pnpm
```

Add, build, and enable the plugin:

```bash
omarchy plugin add https://github.com/gfaurobert/excalidraw-offline-plugin.git
cd ~/.config/omarchy/plugins/gregoire.excalidraw
scripts/install.sh          # builds the Qt host, frontend, and bundled CLI
omarchy plugin enable gregoire.excalidraw
```

`omarchy plugin add` only clones the repo — run `scripts/install.sh` once (and after updates) to build. Requires Omarchy with `omarchy-shell`, Hyprland, and Quickshell 0.3.2+.

### Optional: `Super+E` shortcut

The plugin never touches your Hyprland bindings. To add a run-or-raise shortcut:

```lua
o.bind("SUPER + E", "Excalidraw", hl.dsp.exec_cmd("omarchy-shell shell summon gregoire.excalidraw ''"))
```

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
omarchy-shell shell ipc call excalidraw open ~/Notes/diagram.excalidraw   # open (or focus) a file
omarchy-shell shell ipc call excalidraw new                               # new untitled canvas
omarchy-shell shell ipc call excalidraw reload ~/Notes/diagram.excalidraw # force reload from disk
omarchy-shell shell ipc call excalidraw list                              # open windows as JSON

omarchy-shell shell summon gregoire.excalidraw ''                          # start screen
omarchy-shell shell summon gregoire.excalidraw '{"path":"/abs/path/diagram.excalidraw"}'
```

Paths must point to an existing file; the plugin does not create it.

## Bundled CLI

`bin/excalidraw` wraps a pinned `@excalidraw/cli` and works without the GUI:

```bash
EXC=~/.config/omarchy/plugins/gregoire.excalidraw/bin/excalidraw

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

Built on [Excalidraw](https://github.com/excalidraw/excalidraw) (MIT) and [`@excalidraw/cli`](https://www.npmjs.com/package/@excalidraw/cli). Not affiliated with the Excalidraw team.
