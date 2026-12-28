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

Text supports ASCII letters, digits, spaces and common punctuation. Lowercase letters
are drawn as uppercase glyphs. Each command needs its own letter; repeat the letter
for additional segments.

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
must fit in the 1 MiB control socket limit. Invalid input is rejected completely
before anything is sent to the canvas.

Playback options are the same as for \`draw-strokes\`: \`--socket\`, \`--file\`,
\`--mode append|replace\`, \`--duration\`, \`--pause\`, \`--no-fit\` and \`--no-wait\`.
\`--no-fit\` only disables viewport adjustment; it does not disable the \`--fit\`
geometry transform. Stop playback with Esc or \`./bin/excalidraw cancel-draw\`.

This grammar was inspired by [Omarchy Doodle](https://github.com/tcballard/omarchy-doodle),
which is available under the MIT License. This compiler is an independent
implementation and does not include Omarchy Doodle code.
