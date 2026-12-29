---
name: excalidraw-sketching
description: >-
  Help humans use Excalidraw Offline (Omarchy Linux plugin, Ctrl+K command
  palette, live reload, bundled @excalidraw/cli) and create or edit agent
  sketches as plain JSON under sketches/. Use for wireframes, diagrams, CAD
  outlines, opening/reloading drawings via Omarchy IPC, rendering/checking
  scenes with the local CLI, drawing original illustrations live with
  draw-sketch or trace-image, or installing this skill via Ctrl+K → Skills.
---

# Excalidraw Offline (Omarchy Plugin) — agent guide

**Excalidraw Offline** (`gfaurobert.excalidraw-offline`) is a **Linux / Omarchy** QuickShell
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
  `~/.config/gfaurobert.excalidraw-offline/recent.json`).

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
omarchy-shell excalidraw open /abs/path/to/drawing.excalidraw

# Trigger a reload on an open drawing
omarchy-shell excalidraw reload /abs/path/to/drawing.excalidraw

# List open Excalidraw Offline windows (JSON)
omarchy-shell excalidraw list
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
`omarchy-shell excalidraw open "<abs-path>"` when appropriate.

### Document format

```json
{
  "type": "excalidraw",
  "version": 2,
  "source": "gfaurobert.excalidraw-offline",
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
EXCALIDRAW_CLI="$HOME/.config/omarchy/plugins/gfaurobert.excalidraw-offline/bin/excalidraw"
```

Free, offline, no Excalidraw+ login needed for local commands:

```bash
# Render a local .excalidraw file to PNG or SVG
"$EXCALIDRAW_CLI" render sketches/architecture.excalidraw --scale 2 --out /tmp/architecture.png

# Check a local .excalidraw file for layout problems (overlaps, clipping, etc.)
"$EXCALIDRAW_CLI" check sketches/architecture.excalidraw

# Convert a Mermaid diagram into an Excalidraw scene, PNG, or SVG
"$EXCALIDRAW_CLI" mermaid diagram.mmd --out sketches/diagram.excalidraw

# Lay out a diagram spec (nodes, groups, edges) into an Excalidraw scene, PNG, or SVG
"$EXCALIDRAW_CLI" diagram spec.json --out sketches/diagram.excalidraw
```

Run `"$EXCALIDRAW_CLI" <command> --help` for full flags.

---

## Quality checklist (agent sketches)

1. Valid JSON at `sketches/<name>.excalidraw`
2. Labels via bound text or free-standing text (no fake `"text"` property on shapes)
3. Run `"$EXCALIDRAW_CLI" check sketches/<name>.excalidraw` to catch layout issues

---

## Live drawing on the open canvas

Besides writing .excalidraw files, agents can draw **native freehand strokes live**
on an open Excalidraw Offline canvas, so the human watches the drawing appear
stroke by stroke. The human can press **Esc** or the banner's **Stop** button at
any time; completed strokes stay, and **Ctrl+Z** undoes the drawing one stroke at
a time.

```bash
EXCALIDRAW_CLI="$HOME/.config/omarchy/plugins/gfaurobert.excalidraw-offline/bin/excalidraw"
```

Run "$EXCALIDRAW_CLI" --help to list every command. Full grammar and options:
docs/live-drawing.md in the plugin folder.

### Choose a mode

| Goal | Mode | Command |
|------|------|---------|
| Boxes, arrows, labels, layouts, wireframes, floor plans, charts | **Structured diagramming** | Write .excalidraw JSON under sketches/, or use mermaid / diagram, then open it |
| Clean icons, diagrams, mascots, architectural or UI sketches, emblems and stylized line art where you control every stroke: a pony, a badge logo, a doodle | **Direct curve sketching** | draw-sketch |
| Realistic or highly detailed illustrations: realistic food, animals, portraits, complex crests such as a detailed wine and cheese emblem, a fairy on a unicorn | **Traced line art** | trace-image |

Rules of thumb:

- If the result needs crisp shapes, aligned boxes or readable labels, use
  structured diagramming.
- If you can write the subject as a few dozen curves, use draw-sketch: it is
  editable text, easy to refine, and draws in a deliberate order.
- If the subject is too intricate to write by hand but you have (or can make) a
  clean line-art image, use trace-image.
- If the human asks for something **realistic** or richly detailed, prefer
  trace-image: first generate or source clean, high-contrast black-on-white line
  art (PNG, JPEG, WebP or a self-contained SVG), check that image, then stream it
  live with trace-image. Use draw-sketch for the lettering or labels on top with
  --mode append.
- If the human asks for a clean, stylized emblem or icon, use draw-sketch and
  build it carefully with the craft rules below.
- You can combine modes: for example trace a character, then add a label with
  draw-sketch using --mode append.

### Find and check the target canvas

```bash
# Is a canvas open? Prints JSON: canvasOpen, elementCount, drawing, path
"$EXCALIDRAW_CLI" canvas-status

# Every running window, including Start screens
"$EXCALIDRAW_CLI" canvas-status --all

# Target a specific window by its .excalidraw file or control socket
"$EXCALIDRAW_CLI" canvas-status --file /abs/path/drawing.excalidraw
"$EXCALIDRAW_CLI" draw-sketch pony.sketch --socket /tmp/exoff-dev.sock
```

Without --file or --socket, commands use the first open canvas window. They fail
with a clear error (exit code 1) when no window is open or the window is on the
Start screen; ask the human to open or create a canvas in that case.

### Direct curve sketch: draw-sketch

```bash
# Check the compiled strokes without touching the canvas
"$EXCALIDRAW_CLI" draw-sketch pony.sketch --output /tmp/pony.json

# Draw it live in about 6 seconds, placed inside a canvas box
"$EXCALIDRAW_CLI" draw-sketch pony.sketch --fit 100,80,700,520 --duration 6000
```

The grammar uses M/L/Q/C/Z paths, E ellipses, R rounded rectangles, A arrows and
T stroke text, plus color, width, opacity, roughness, pressure and layers.
See tests/fixtures/pony.sketch in the plugin folder for a complete example.

Composing a clean multi-stroke sketch:

1. Plan the canvas area first and write coordinates for that area, or write in
   any convenient coordinates and place the result with --fit x,y,width,height.
2. Draw large outlines first, then inner shapes, then small details and text.
   Strokes play back in file order.
3. Use one stroke per continuous pen line. Start a new stroke with M.
4. Prefer a few smooth curves (Q, C) over many short lines.
5. Use layers or {style} prefixes to vary color or width, for example a thicker
   outline and thinner details.
6. Keep text short; T draws capital-letter stroke glyphs.
7. Compile with --output first when unsure: errors name the line, and nothing is
   sent to the canvas if any part is invalid.
8. Set roughness 0 for crisp, controlled line art; roughness above 0 adds wobble.

### Pen width and color

Excalidraw draws freehand strokes much thicker than the `width` value suggests.

- Use `width 0.6` to `1.4` for crisp pen drawing.
- Use `0.6` to `0.9` for lettering and fine detail, `1.0` to `1.4` for main outlines.
- Avoid `2.5` and above on small shapes or text: strokes turn into blobs and
  letters close up.
- Dark mode inverts colors: dark inks become bright tones on a dark canvas.
  Pick distinct mid-contrast hues, and check the real appearance with snapshot.

### Straight edges, corners and lettering

The compiler densifies straight edges and pins sharp corners automatically, so
`L`, `Z`, `R` and `A` render straight and crisp. Letters with sharp corners are
separate strokes. Still:

- Start a new stroke (M) where two shapes meet at a sharp edge if you want a
  visible pen lift there.
- Keep lettering large enough: a `T` size of about 28 or more for a wordmark,
  16 or more for a tagline, with width 0.6 to 0.9.
- `T` draws capitals; it supports `&`, `+` and common punctuation such as
  `'`, `/`, `:`, `-`, `.`, `,`, `!`, `?`.
- Leave clear space between text and nearby lines or frames.

### 3D objects and realistic silhouettes

Build solid objects from distinct perspective planes, with a separate stroke for
each face so corners stay sharp. Never trace a 3D object as one continuous
polyline around its corners.

Example, a cheese wedge:

1. Top plane: a flat isometric triangle or parallelogram with crisp corners.
2. Front face: a crisp vertical face under the front edges, with a cut edge.
3. Rind: the curved, slightly textured side or back edge, drawn as its own curve.
4. Holes: ellipses on the front face, plus small half-ellipses or arcs where a
   hole is cut open on an edge.
5. Subtle hatching or short rind marks last, in a finer width.

Visual hierarchy:

1. Outer silhouette first, slightly heavier width (about 1.2 to 1.4).
2. Interior structure next (about 0.9 to 1.1).
3. Fine texture, highlights and shine last (about 0.6 to 0.8).

For a stemmed wine glass: rim ellipse, two bowl curves meeting at the bottom of
the bowl, a thin stem, a foot ellipse, a liquid surface as a shallow ellipse
(meniscus), and one short highlight curve inside the bowl.

### Traced line art: trace-image

```bash
"$EXCALIDRAW_CLI" trace-image fairy-unicorn.jpg --fit 0,0,1000,750 --duration 12000
```

Use dark, clean lines on a white or transparent background, with little shading
or hatching. Use --invert for light lines on a dark background and --colors to
keep line colors. If the trace is too busy, raise --simplify or lower
--max-strokes. Inputs are limited to 20 MiB and 40 megapixels.

### Playback options (all drawing commands)

| Option | Meaning |
|--------|---------|
| --mode append | Keep existing elements and add the new strokes (default) |
| --mode replace | Clear the canvas first, then draw |
| --duration <ms> | Total playback time, 0 to 120000; 0 draws instantly. Pauses shrink so the drawing finishes within this time |
| --pause <ms> | Pen-lift pause between strokes, 0 to 5000 |
| --fit x,y,w,h | Place and scale the drawing geometry into this canvas box |
| --no-fit | Do not pan or zoom the viewport to the new drawing |
| --no-wait | Return as soon as playback starts |
| --socket / --file | Choose the target window |

By default the command waits until playback finishes. Exit codes: 0 finished,
1 error or rejected drawing, 2 stopped.

### Stop

```bash
"$EXCALIDRAW_CLI" cancel-draw
```

Stops playback immediately and keeps completed strokes. Pressing Ctrl+C in a
waiting draw command also stops playback.

### Limits

- At most 500 strokes per drawing, 4096 points per stroke and 32768 points in total.
- Coordinates must be finite and within ±1000000.
- Colors are hex (#RGB, #RGBA, #RRGGBB, #RRGGBBAA) or transparent.
- Width 0.25 to 64, opacity 0 to 100, roughness 0 to 3.
- Each control socket message is below 1 MiB; larger drawings are uploaded in
  chunks automatically. Drawings above 8 MiB are rejected.
- Invalid drawings are rejected completely before anything is drawn.

### Sketch-and-look refinement pass

1. Draw the first version (append mode when the canvas already has content).
2. Take a snapshot of the canvas and look at it:
   ```bash
   "$EXCALIDRAW_CLI" snapshot --output /tmp/canvas.png
   "$EXCALIDRAW_CLI" snapshot --format json --output /tmp/canvas.excalidraw
   ```
   The PNG shows what the human sees. The JSON snapshot lists every element with
   its position, which helps you place additions precisely.
3. **Look at the rendered PNG yourself.** This visual self-review is mandatory;
   do not declare a drawing done from the sketch source alone. Check:
   - every piece of text is fully readable, letter by letter;
   - each object is recognizable from its silhouette (a cheese wedge looks like
     a 3D wedge, a glass looks like a glass);
   - alignment, spacing and overlaps with existing content;
   - stroke thickness: lines crisp, not blobby, details not lost.
4. Add or refine strokes with --mode append (never replace, unless the human
   asked to clear the canvas or the whole drawing is your own draft being
   redrawn). Append keeps every unrelated existing element unchanged. Use --fit
   or --translate to put the additions in the right spot. When redrawing your
   own draft and replace is allowed, use --mode replace.
5. Snapshot again and repeat until the drawing matches the request.
