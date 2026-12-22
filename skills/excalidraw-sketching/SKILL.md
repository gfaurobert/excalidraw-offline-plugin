---
name: excalidraw-sketching
description: >-
  Help humans use Excalidraw Offline (Omarchy Linux plugin, Ctrl+K command
  palette, live reload, bundled @excalidraw/cli) and create or edit agent
  sketches as plain JSON under sketches/. Use for wireframes, diagrams, CAD
  outlines, opening/reloading drawings via Omarchy IPC, rendering/checking
  scenes with the local CLI, or installing this skill via Ctrl+K → Skills.
---

# Excalidraw Offline (Omarchy Plugin) — agent guide

**Excalidraw Offline** (`gregoire.excalidraw`) is a **Linux / Omarchy** QuickShell
plugin backed by an out-of-process Qt6 WebEngine host (`omarchy-excalidraw`).
It runs upstream `@excalidraw/excalidraw` completely offline (local bundled
fonts, native Qt file dialogs, automatic Omarchy theme syncing, and live file
watching for external agent edits). No Excalidraw+ account, no MCP server, no
cloud sync, and no share links.

Agents typically either **(A)** help a human use the plugin GUI/CLI, or **(B)**
read/write sketch JSON under `sketches/` and open/render/check it locally.

## Install this skill

Open the command palette (**Ctrl+K**) → **Skills — Install excalidraw-sketching**
to copy `SKILL.md` and `references/` from the plugin folder (file copy, not a
symlink):

1. Choose **Global (`~`)**, **Project**, or **Custom**.
2. For **Global** or **Project**, pick one or more agent targets (defaults:
   **Grok Build**, **Grok**, `.agents/skills` and **Claude Code**).
3. **Custom** — pick any folder; the skill is copied to
   `<folder>/excalidraw-sketching/`.

| Target | Global path | Project path |
|--------|-------------|--------------|
| Grok Build | `~/.cursor/skills/excalidraw-sketching/` | `<root>/.cursor/skills/excalidraw-sketching/` |
| Grok | `~/.grok/skills/excalidraw-sketching/` | `<root>/.grok/skills/excalidraw-sketching/` |
| `.agents/skills` (Codex, GitHub Copilot, Gemini CLI, OpenCode, Amp, Goose, Roo Code, Windsurf) | `~/.agents/skills/excalidraw-sketching/` | `<root>/.agents/skills/excalidraw-sketching/` |
| Claude Code | `~/.claude/skills/excalidraw-sketching/` | `<root>/.claude/skills/excalidraw-sketching/` |
| Kiro | `~/.kiro/skills/excalidraw-sketching/` | `<root>/.kiro/skills/excalidraw-sketching/` |
| Cline | `~/.cline/skills/excalidraw-sketching/` | `<root>/.cline/skills/excalidraw-sketching/` |

## Plugin app — help the human

### Launching & Start screen

- **Super+E** runs or raises Excalidraw Offline (focuses an existing
  `omarchy-excalidraw` window if open, otherwise summons the plugin).
- Cold start shows **New / Open / Recent** (up to 10 MRU paths stored in
  `~/.config/gregoire.excalidraw/recent.json`).

### Command Palette & Shortcuts

Press **Ctrl+K** anywhere (start screen or canvas) to open the Omarchy-styled
command palette.

| Action | Shortcut | Notes |
|--------|----------|-------|
| Command Palette | **Ctrl+K** | Fuzzy filter all commands, Skills, and Info |
| Toggle Dark / Light Theme | **Ctrl+T** | Switches Excalidraw canvas theme (default follows Omarchy theme) |
| New Canvas | **Ctrl+N** | Opens a blank untitled canvas |
| Open File… | **Ctrl+O** | Native file picker |
| Save | **Ctrl+S** | Saves to current path (or prompts Save As if Untitled) |
| Save As… | **Ctrl+Shift+S** | Native save picker |
| Reload from Disk | **Ctrl+R** | Re-reads the saved `.excalidraw` file from disk |
| Export Image… | **Ctrl+Shift+E** | Opens Excalidraw's PNG / SVG / clipboard export dialog |
| Back to Start Screen | **Ctrl+W** | Returns to New / Open / Recent |
| Close Window | **Ctrl+Q** | Closes the host window |
| Skills — Install excalidraw-sketching | *(Ctrl+K)* | Copies this skill to Global / Project / Custom targets |
| Info — About & Runtime | *(Ctrl+K)* | Shows plugin version, Excalidraw version, Qt6 runtime, config dir, and assets notes |

### Live reload, autosave & assets

- **Autosave:** Once a drawing has a path on disk, edits autosave automatically
  (~1.5s debounce). Untitled sketches require Save / Save As first.
- **Live reload:** The host watches the open `.excalidraw` file and its sibling
  `assets/` folder. When an agent edits the file on disk, a clean canvas reloads
  automatically (preserving viewport); if the human has unsaved local edits, a
  conflict banner offers **Reload (discard mine)**, **Keep mine**, or **Cancel**.
- **Assets:** Embedded images are stored as files under `assets/` beside the
  `.excalidraw` file so JSON stays small and diff-friendly.

### Opening or reloading from a terminal / agent (Omarchy IPC)

```bash
# Open an existing drawing in Excalidraw Offline (focuses if already open)
omarchy-shell shell ipc call excalidraw open /abs/path/to/drawing.excalidraw

# Trigger a reload on an open drawing
omarchy-shell shell ipc call excalidraw reload /abs/path/to/drawing.excalidraw

# List open Excalidraw Offline windows (JSON)
omarchy-shell shell ipc call excalidraw list
```

Create the `.excalidraw` JSON file first before calling `open` (missing files
fail with an error rather than creating a blank file).

---

## Agent sketching (file CRUD)

Sketch by **writing and editing `.excalidraw` JSON** under the workspace
`sketches/` folder. Source of truth is the file on disk.

**Do not** use MCP tools, `mcp-excalidraw-server`, `npx` canvas servers, REST
canvas APIs, or share-link uploads.

### Scope

1. **UI wireframes** — screens, flows, controls
2. **Diagrams** — architecture, flow, decision trees
3. **CAD object sketches** — orthographic outlines, callouts (intent notes, not
   parametric models)

### File ops

Root: `<workspace-root>/sketches/` (create if missing).

| Op | How |
|----|-----|
| Create | Write `sketches/<name>.excalidraw` (valid scene JSON) |
| Read | Read file; summarize by `id` / label |
| Update | Patch elements; rewrite file |
| Delete | Remove file (+ unused `sketches/assets/<id>.*` if any) |

Naming: slug `sketches/<name>.excalidraw`; if it exists, edit it — do not
overwrite blindly. Only write under `sketches/`; plain JSON (not Obsidian
`.excalidraw.md`).

After create/update: give the human the path and open or reload it via
`omarchy-shell shell ipc call excalidraw open "<abs-path>"` when appropriate.

### Document format

```json
{
  "type": "excalidraw",
  "version": 2,
  "source": "gregoire.excalidraw",
  "elements": [],
  "appState": {
    "viewBackgroundColor": "#ffffff",
    "gridSize": 20
  },
  "files": {}
}
```

Pretty-print with 2 spaces + trailing newline. Element/label rules:
`references/cheatsheet.md`.

---

## Local Agent CLI (bundled `@excalidraw/cli`)

The plugin ships a self-contained `@excalidraw/cli` wrapper at:

```bash
EXCALIDRAW_CLI="$HOME/.config/omarchy/plugins/gregoire.excalidraw/bin/excalidraw"
```

Free, offline, no Excalidraw+ login needed for local commands:

```bash
# Render a local .excalidraw file to PNG or SVG
"$EXCALIDRAW_CLI" render sketches/architecture.excalidraw -o /tmp/architecture.png

# Check a local .excalidraw file for layout problems (overlaps, clipping, etc.)
"$EXCALIDRAW_CLI" check sketches/architecture.excalidraw

# Convert a Mermaid diagram into an Excalidraw scene, PNG, or SVG
"$EXCALIDRAW_CLI" mermaid diagram.mmd -o sketches/diagram.excalidraw

# Lay out a diagram spec (nodes, groups, edges) into an Excalidraw scene, PNG, or SVG
"$EXCALIDRAW_CLI" diagram spec.json -o sketches/diagram.excalidraw
```

Run `"$EXCALIDRAW_CLI" <command> --help` for full flags.

---

## Quality checklist (agent sketches)

1. Valid JSON at `sketches/<name>.excalidraw`
2. Labels via bound text or free-standing text (no fake `"text"` property on shapes)
3. Run `"$EXCALIDRAW_CLI" check sketches/<name>.excalidraw` to catch layout issues
