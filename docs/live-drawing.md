# Live drawing on Linux/Omarchy

## Direct agent sketches

Write a sketch as plain text and compile it into native, editable freehand strokes:

\`\`\`bash
# Compile to stroke JSON without opening or changing a canvas
./bin/excalidraw draw-sketch tests/fixtures/pony.sketch --output /tmp/pony.json

# Animate it on the open canvas
./bin/excalidraw draw-sketch tests/fixtures/pony.sketch --duration 8000
\`\`\`

Use \`-\` as the input to read a sketch from stdin, and \`--output -\` to print JSON.
Combine \`--output <file> --live\` to save and draw in one command.
The compiler uses only Node.js built-ins and treats the sketch strictly as data.

### Grammar

Coordinates are canvas units: x increases to the right and y increases downward.
Numbers may be separated by spaces or commas. Uppercase path commands use absolute
coordinates; lowercase path commands use coordinates relative to the current point.
The first relative move is relative to the previous pen position, initially 0,0.

| Command | Meaning |
| --- | --- |
| \`M x y\` | Lift the pen and start a new stroke |
| \`L x y\` | Draw a straight line |
| \`Q cx cy x y\` | Draw a quadratic Bézier curve |
| \`C c1x c1y c2x c2y x y\` | Draw a cubic Bézier curve |
| \`Z\` | Close the current path with a line back to its start |
| \`E cx cy rx ry [rotation]\` | Draw an ellipse; optional rotation is in degrees |
| \`R x y width height [radius]\` | Draw a rectangle with optional rounded corners |
| \`A x1 y1 x2 y2 [headSize]\` | Draw an arrow as a shaft and an arrowhead |
| \`T x y size "text"\` | Draw single-line stroke text; x,y is the top-left corner |

Text supports ASCII letters, digits, spaces and common punctuation, including
`&`, `+`, `'`, `/` and `:`. Lowercase letters are drawn as uppercase glyphs. Letters
are spaced proportionally. Each command needs its own letter; repeat the letter
for additional segments.

Straight edges (`L`, `Z`, rectangles and arrows) are sampled densely, and sharp
corners are pinned, so freehand rendering keeps lines straight and corners crisp.
Letters with sharp corners are drawn as separate strokes. For crisp pen lines use
`width` 0.6 to 1.4 (0.6 to 0.9 for lettering); large widths look much heavier than
the number suggests.

### Styles and layers

| Directive | Meaning |
| --- | --- |
| \`color #e06c75\` | Hex color (#RGB, #RGBA, #RRGGBB, #RRGGBBAA) or \`transparent\` |
| \`width 3\` | Stroke width, 0.25 to 64 (default 2) |
| \`opacity 80\` | Opacity, 0 to 100 (default 100) |
| \`roughness 0\` | Roughness, 0 to 3 (default 0) |
| \`pressure on\` | Simulate pen pressure: \`on\` or \`off\` (default off) |
| \`layer name\` | Switch to a named layer, which remembers its own style |

If no color is set, the canvas uses its default ink color.
A prefix block changes only the following path (including its subpaths) or shape:
\`{color=#ff0000 width=4} E 50 50 20 20\`.
Layers do not change drawing order: strokes are always emitted in input order.
Comments start with \`//\`, or with \`#\` followed by whitespace.

### Transforms and fitting

\`\`\`text
transform scale 2
transform rotate 15
transform translate 100 50
transform fit 0 0 800 600
\`\`\`

These directives apply to the whole sketch, in the order written, after all geometry
is read. CLI transforms run afterwards in the order scale, rotate, translate, fit:

\`\`\`bash
./bin/excalidraw draw-sketch sketch.txt --scale -1,1 --fit 100,100,600,400 --output -
\`\`\`

Scale and rotation are around the origin. A negative scale mirrors the drawing.
Fitting preserves the aspect ratio and centers the drawing in the requested box.
Stroke widths remain in canvas units.

### Example

\`\`\`text
color #3b5b92
width 3
M 100 200 C 150 100 250 100 300 200
{color=#e06c75} E 200 220 30 30
R 80 260 240 60 12
A 330 290 420 290
T 110 278 24 "HELLO"
\`\`\`

### Limits and playback

A drawing may contain at most 500 strokes, 4096 points per stroke and 32768 points
in total. Coordinates must be finite and within ±1000000. The serialized command
is uploaded in chunks when it exceeds one 1 MiB control socket message. Invalid input is rejected completely
before anything is sent to the canvas.

Playback options are the same as for \`draw-strokes\`: \`--socket\`, \`--file\`,
\`--mode append|replace\`, \`--duration\`, \`--pause\`, \`--no-fit\` and \`--no-wait\`.
\`--no-fit\` only disables viewport adjustment; it does not disable the \`--fit\`
geometry transform. Stop playback with Esc or \`./bin/excalidraw cancel-draw\`.

This grammar was inspired by [Omarchy Doodle](https://github.com/tcballard/omarchy-doodle),
which is available under the MIT License. This compiler is an independent
implementation and does not include Omarchy Doodle code.

## Tracing line-art images

The tracer runs entirely offline and converts an image into editable freehand strokes:

\`\`\`bash
# Compile to stroke JSON
./bin/excalidraw trace-image tests/fixtures/fairy-unicorn.jpg \
  --fit 0,0,1000,750 --output /tmp/fairy.json

# Draw live on the open canvas
./bin/excalidraw trace-image tests/fixtures/fairy-unicorn.jpg \
  --fit 0,0,1000,750 --duration 12000
\`\`\`

PNG decoding is built in. JPEG and WebP use ImageMagick or FFmpeg; SVG uses librsvg
(\`rsvg-convert\`) or ImageMagick. Install ImageMagick on Omarchy with
\`sudo pacman -S imagemagick\`. No additional JavaScript dependencies are required.
If you add JavaScript dependencies during development, install them with
\`mise exec -- pnpm install\`.

The tracer separates ink from the background, removes small specks, and thins lines
to their centerlines. It then smooths and simplifies the paths and joins branches
that continue naturally through intersections. By default it draws long structural
strokes first and details afterwards. If an image is too detailed, it simplifies
further and keeps the longest strokes to stay within the same limits as direct sketches.

### Best input images

- Use dark, clean lines on a plain white or transparent background.
- Prefer uniform line widths of roughly 2 to 6 pixels, with little shading,
  hatching or large filled areas. Filled shapes are reduced to centerlines too.
- Leave space between separate lines so they do not merge.
- Use an image around 800 to 1400 pixels on its longest side. Larger images are
  reduced to 1400 pixels for tracing.
- For light lines on a dark background, pass \`--invert\`.
- Input files may be up to 20 MiB and 40 megapixels. SVG files must be self-contained.

### Tracing options

| Option | Meaning |
| --- | --- |
| \`--threshold <0-255>\` | Brightness threshold for ink; higher values include lighter lines (default 160) |
| \`--invert\` | Trace light lines on a dark background |
| \`--colors\` | Preserve the colors of the image's lines |
| \`--color <hex>\` | Use one color; otherwise the canvas default ink is used |
| \`--width\`, \`--opacity\`, \`--roughness\` | Set stroke style |
| \`--min-noise <n>\` | Remove connected specks smaller than n pixels (default 8) |
| \`--simplify <n>\` | Simplification tolerance in working pixels (default 0.8) |
| \`--order artist\|travel\|none\` | Structural strokes first, shortest pen travel, or extraction order |
| \`--max-strokes <n>\` | Lower the stroke budget (maximum 500) |
| \`--max-points <n>\` | Lower the point budget (maximum 32768) |

Without a transform, coordinates correspond to the original image's pixels.
\`--fit x,y,width,height\` places and centers the drawing in that canvas box.
A blank image produces an empty stroke list and a message, without changing the canvas.
Run \`./bin/excalidraw trace-image --help\` for all options.


## Commands, status, Stop and snapshots

```bash
./bin/excalidraw --help            # lists the live drawing commands
./bin/excalidraw canvas-status     # JSON: canvasOpen, elementCount, drawing, path
./bin/excalidraw canvas-status --all
./bin/excalidraw snapshot --output /tmp/canvas.png
./bin/excalidraw snapshot --format json --output /tmp/canvas.excalidraw
./bin/excalidraw cancel-draw       # Stop
```

canvas-status reports whether the target window shows a canvas, how many elements
it has and whether a live drawing is in progress. snapshot saves a PNG of the
current canvas (longest side at most 1600 pixels) or, with --format json, the
scene JSON. Snapshot files are written atomically, and writing through a symlink
is refused.

All drawing commands use these exit codes: 0 when playback finished, 1 on error
or when the drawing was rejected, and 2 when playback was stopped.

## Large drawings and chunks

Each control socket message must stay below 1 MiB. When a drawing's command would
be larger, the CLI uploads it as ordered chunks of about 512 KiB. The host keeps
the chunks until the last one arrives, then validates the whole drawing and
starts playback only if it is valid. Stop (cancel-draw) discards an upload that
is still in progress. A drawing is limited to 64 chunks and 8 MiB in total.

## Input confinement

Set EXOFF_INPUT_ROOT to a directory to restrict draw-strokes, draw-sketch and
trace-image inputs to files inside it. Paths are resolved through symlinks before
the check, so a symlink inside the root that points outside is rejected.
