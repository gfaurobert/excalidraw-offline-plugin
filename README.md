# gregoire.excalidraw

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
omarchy plugin enable gregoire.excalidraw
```

Later distribution install:

```bash
omarchy plugin add <git-url> --enable
cd ~/.config/omarchy/plugins/gregoire.excalidraw
scripts/install.sh
```

`omarchy plugin add` clones the repository and does not compile the host. Run `scripts/install.sh` after adding the plugin. Until that build finishes, summon logs that the host binary is missing and the shell keeps running.

Validate the installed tree:

```bash
omarchy plugin validate ~/.config/omarchy/plugins/gregoire.excalidraw
```

## Open a drawing

```bash
omarchy-shell shell summon gregoire.excalidraw '{"path":"/abs/path/diagram.excalidraw"}'
omarchy-shell shell summon gregoire.excalidraw ''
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
o.bind("SUPER + D", "Excalidraw", hl.dsp.exec_cmd("omarchy-shell shell summon gregoire.excalidraw ''"))
```

## Tests

```bash
make test
```

Live desktop checks are listed in `docs/superpowers/plans/2026-12-21-excalidraw-omarchy-plugin.md` Task 6.
