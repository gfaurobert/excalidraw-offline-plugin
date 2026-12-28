// Data-only compiler for the compact sketch grammar documented in docs/live-drawing.md.
import {
  LIMITS, num, styleValue, outputStyle, checkPoint, segmentDistance,
  validateTransform, applyTransforms, finalizeStrokes,
} from "./stroke-common.mjs";
import { textStrokes } from "./stroke-font.mjs";

const PATH = new Set(["M", "L", "Q", "C", "Z"]);
const SHAPES = new Set(["E", "R", "A", "T"]);
const STYLES = new Set(["color", "width", "opacity", "roughness", "pressure"]);

function tokenize(source) {
  if (typeof source !== "string") throw new Error("sketch input must be text");
  if (Buffer.byteLength(source, "utf8") > LIMITS.payloadBytes) throw new Error("sketch input exceeds 1 MiB limit");
  const tokens = [];
  let i = 0, line = 1;
  const number = /[+-]?(?:(?:\d+(?:\.\d*)?)|(?:\.\d+))(?:[eE][+-]?\d+)?/y;
  const special = /[+-]?(?:NaN|Infinity|Inf)\b/iy;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\n") { line++; i++; continue; }
    if (ch === " " || ch === "\t" || ch === "\r") { i++; continue; }
    if ((ch === "/" && source[i + 1] === "/") ||
        (ch === "#" && (i + 1 === source.length || /\s/.test(source[i + 1])))) {
      while (i < source.length && source[i] !== "\n") i++;
      continue;
    }
    const fail = (msg) => { throw new Error(`line ${line}: ${msg}`); };
    special.lastIndex = i;
    const sp = special.exec(source);
    if (sp) fail(`non-finite number: ${sp[0]}`);
    if (/[0-9.+-]/.test(ch)) {
      number.lastIndex = i;
      const m = number.exec(source);
      if (!m) fail(`malformed number near ${JSON.stringify(source.slice(i, i + 12))}`);
      const value = Number(m[0]);
      if (!Number.isFinite(value)) fail(`non-finite number: ${m[0]}`);
      i += m[0].length;
      if (i < source.length && /[0-9.]/.test(source[i])) fail("malformed number");
      tokens.push({ type: "number", value, line });
    } else if (ch === "#") {
      let j = i + 1;
      while (j < source.length && !/[\s,{}=]/.test(source[j])) j++;
      tokens.push({ type: "color", value: source.slice(i, j), line });
      i = j;
    } else if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < source.length && /[A-Za-z0-9_-]/.test(source[j])) j++;
      tokens.push({ type: "word", value: source.slice(i, j), line });
      i = j;
    } else if (ch === '"') {
      let j = i + 1;
      let closed = false;
      while (j < source.length) {
        if (source[j] === "\n" || source[j] === "\r") break;
        if (source[j] === "\\") { j += 2; continue; }
        if (source[j] === '"') { closed = true; break; }
        j++;
      }
      if (!closed) fail("malformed text: unterminated quoted string");
      let value;
      try { value = JSON.parse(source.slice(i, j + 1)); }
      catch { fail("malformed text: invalid escape in quoted string"); }
      tokens.push({ type: "string", value, line });
      i = j + 1;
    } else if (",{}=".includes(ch)) {
      tokens.push({ type: ch, value: ch, line });
      i++;
    } else {
      fail(`malformed syntax: unexpected character ${JSON.stringify(ch)}`);
    }
    if (tokens.length > 200000) fail("sketch has too many tokens");
  }

  // Commas may only separate two numeric arguments.
  const clean = [];
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.type === ",") {
      if (tokens[k - 1]?.type !== "number" || tokens[k + 1]?.type !== "number") {
        throw new Error(`line ${t.line}: malformed syntax: misplaced comma`);
      }
    } else clean.push(t);
  }
  return clean;
}

const midpoint = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

function flattenBezier(ctrl, tolerance, emit, depth = 0) {
  const a = ctrl[0], b = ctrl[ctrl.length - 1];
  let flat = true;
  for (let i = 1; i < ctrl.length - 1; i++) {
    if (segmentDistance(ctrl[i], a, b) > tolerance) { flat = false; break; }
  }
  if (flat) { emit(b); return; }
  if (depth >= 20) {
    throw new Error("curve is too complex to sample within the point limit");
  }
  let level = ctrl;
  const left = [ctrl[0]], right = [ctrl[ctrl.length - 1]];
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length - 1; i++) next.push(midpoint(level[i], level[i + 1]));
    left.push(next[0]);
    right.unshift(next[next.length - 1]);
    level = next;
  }
  flattenBezier(left, tolerance, emit, depth + 1);
  flattenBezier(right, tolerance, emit, depth + 1);
}

function arcPoints(cx, cy, rx, ry, rotation, from, to, tolerance) {
  const radius = Math.max(rx, ry);
  // Bound the sagitta of each chord.
  let step = Math.PI / 12;
  if (radius > tolerance) {
    const ratio = Math.min(1, tolerance / radius);
    step = Math.min(step, 2 * Math.acos(1 - ratio));
  }
  step = Math.max(step, 1e-6);
  const count = Math.max(1, Math.ceil(Math.abs(to - from) / step));
  if (count > LIMITS.pointsPerStroke) {
    throw new Error(`curve exceeds limit of ${LIMITS.pointsPerStroke} points per stroke`);
  }
  const c = Math.cos(rotation), s = Math.sin(rotation);
  const out = [];
  for (let i = 0; i <= count; i++) {
    const angle = from + ((to - from) * i) / count;
    const x = rx * Math.cos(angle), y = ry * Math.sin(angle);
    out.push([cx + x * c - y * s, cy + x * s + y * c]);
  }
  return out;
}

function compileOnce(tokens, transforms, tolerance) {
  let index = 0;
  const strokes = [];
  let totalPoints = 0;
  let path = null;
  let start = null;
  let lastPen = [0, 0];
  let override = null;
  let overrideUsed = false;
  const layers = new Map([["default", { width: 2, opacity: 100, roughness: 0, pressure: false }]]);
  let layer = "default";
  const internalTransforms = [];

  const peek = () => tokens[index];
  const currentLine = () => (tokens[index] ?? tokens[tokens.length - 1])?.line ?? 1;
  const fail = (msg, line = currentLine()) => { throw new Error(`line ${line}: ${msg}`); };

  function readNumber(name, line) {
    const t = tokens[index];
    if (!t || t.type !== "number") fail(`malformed ${name}: expected a number${t ? `, got ${JSON.stringify(t.value)}` : ", reached end of input"}`, line);
    index++;
    return t.value;
  }
  function readCoord(name, line) {
    const v = readNumber(name, line);
    try { return num(v, "coordinate"); } catch (e) { fail(e.message, line); }
  }
  function optionalNumber(fallback, name, line) {
    return peek()?.type === "number" ? readNumber(name, line) : fallback;
  }
  function noExtra(name) {
    if (peek()?.type === "number") fail(`malformed ${name}: unexpected extra number`);
  }

  function readStyle(key, line) {
    const t = tokens[index++];
    if (!t) fail(`malformed ${key}: missing value`, line);
    let value = t.value;
    if (key === "pressure") {
      if (t.type === "word" && (value === "on" || value === "off")) value = value === "on";
      else fail("invalid pressure: expected on or off", line);
    } else if (key === "color") {
      if (!(t.type === "color" || (t.type === "word" && value === "transparent"))) {
        fail(`invalid color: ${JSON.stringify(value)} (expected a hex color or transparent)`, line);
      }
    } else if (t.type !== "number") {
      fail(`invalid ${key}: expected a number, got ${JSON.stringify(value)}`, line);
    }
    try { return styleValue(key, value); } catch (e) { fail(e.message, line); }
  }

  function endPath() {
    if (path && path.points.length < 2) fail(`malformed path: stroke ${strokes.length} starts with M but draws nothing`, pathLine);
    path = null;
    start = null;
  }
  let pathLine = 1;

  function addStroke(points, line, straight = false) {
    if (strokes.length >= LIMITS.strokes) fail(`stroke count exceeds limit of ${LIMITS.strokes}`, line);
    const style = { ...layers.get(layer), ...(override ?? {}) };
    if (override) overrideUsed = true;
    // straight[i] marks the segment from points[i] to points[i + 1] as a straight edge.
    const s = { points: [], straight: [], ...outputStyle(style) };
    strokes.push(s);
    for (const p of points) append(s, p, line, false, straight);
    return s;
  }
  function append(s, p, line, force = false, straight = false) {
    try { checkPoint(p); } catch (e) { fail(e.message, line); }
    const prev = s.points[s.points.length - 1];
    if (prev && prev[0] === p[0] && prev[1] === p[1] && !force) return;
    if (s.points.length >= LIMITS.pointsPerStroke) fail(`stroke exceeds limit of ${LIMITS.pointsPerStroke} points per stroke`, line);
    if (totalPoints >= LIMITS.totalPoints) fail(`total stroke points exceed limit of ${LIMITS.totalPoints}`, line);
    if (prev) s.straight.push(straight);
    s.points.push([p[0], p[1]]);
    totalPoints++;
  }

  function finishOverride(line) {
    if (override && !overrideUsed) fail("malformed style block: it must precede a drawing command", line);
    override = null;
    overrideUsed = false;
  }

  while (index < tokens.length) {
    const t = tokens[index++];
    const line = t.line;

    if (t.type === "{") {
      endPath();
      finishOverride(line);
      override = {};
      let count = 0;
      while (peek() && peek().type !== "}") {
        const key = tokens[index++];
        if (key.type !== "word" || !STYLES.has(key.value)) fail(`unknown style: ${JSON.stringify(key.value)}`, key.line);
        if (Object.hasOwn(override, key.value)) fail(`malformed style block: duplicate ${key.value}`, key.line);
        if (tokens[index++]?.type !== "=") fail(`malformed style block: expected = after ${key.value}`, key.line);
        override[key.value] = readStyle(key.value, key.line);
        count++;
      }
      if (!peek()) fail("malformed style block: missing }", line);
      index++;
      if (count === 0) fail("malformed style block: empty block", line);
      const next = peek();
      const up = next?.type === "word" ? next.value.toUpperCase() : "";
      if (!(next && ((next.value.length === 1 && (up === "M" || SHAPES.has(next.value)))))) {
        fail("malformed style block: it must precede M, m, E, R, A or T", line);
      }
      continue;
    }

    if (t.type !== "word") fail(`malformed syntax: expected a command, got ${JSON.stringify(t.value)}`, line);
    const cmd = t.value;
    const upper = cmd.length === 1 ? cmd.toUpperCase() : cmd;

    if (PATH.has(upper)) {
      const relative = cmd !== upper;
      if (upper === "M") {
        endPath();
        const x = readCoord(cmd, line), y = readCoord(cmd, line);
        // A relative initial move is measured from the previous pen position, or the origin.
        const base = relative ? lastPen : [0, 0];
        const p = [x + base[0], y + base[1]];
        pathLine = line;
        path = addStroke([p], line);
        start = [...path.points[0]];
        lastPen = [...start];
        noExtra(cmd);
        continue;
      }
      if (!path) {
        if (upper === "Z") fail("malformed Z: no active path to close", line);
        fail(`malformed path: ${cmd} requires a preceding M`, line);
      }
      const cur = path.points[path.points.length - 1];
      const point = () => {
        const x = readCoord(cmd, line), y = readCoord(cmd, line);
        const p = relative ? [cur[0] + x, cur[1] + y] : [x, y];
        try { return checkPoint(p); } catch (e) { return fail(e.message, line); }
      };
      if (upper === "L") {
        append(path, point(), line, false, true);
      } else if (upper === "Q" || upper === "C") {
        const ctrl = [[...cur]];
        const n = upper === "Q" ? 2 : 3;
        for (let k = 0; k < n; k++) ctrl.push(point());
        try {
          flattenBezier(ctrl, tolerance, (p) => append(path, p, line));
        } catch (e) {
          if (e.message.startsWith("line ")) throw e;
          fail(e.message, line);
        }
      } else if (upper === "Z") {
        if (path.points.length < 2) fail("malformed Z: path has no segments", line);
        append(path, [...start], line, false, true);
        // Ensure the closing point is exactly the starting point.
        path.points[path.points.length - 1] = [...start];
        lastPen = [...start];
        path = null;
        start = null;
        noExtra(cmd);
        continue;
      }
      lastPen = [...path.points[path.points.length - 1]];
      noExtra(cmd);
      continue;
    }

    if (!SHAPES.has(cmd) && !STYLES.has(cmd) && cmd !== "layer" && cmd !== "transform") {
      fail("unknown command: " + cmd, line);
    }
    endPath();
    if (overrideUsed) finishOverride(line);

    if (SHAPES.has(cmd)) {
      if (cmd === "E") {
        const cx = readCoord(cmd, line), cy = readCoord(cmd, line);
        const rx = readNumber("ellipse radius", line), ry = readNumber("ellipse radius", line);
        const rotation = optionalNumber(0, cmd, line);
        if (rx <= 0 || ry <= 0) fail("invalid ellipse: radii must be positive", line);
        try {
          num(rx, "ellipse radius"); num(ry, "ellipse radius"); num(rotation, "ellipse rotation", -360000, 360000);
          const pts = arcPoints(cx, cy, rx, ry, rotation * Math.PI / 180, 0, Math.PI * 2, tolerance);
          pts[pts.length - 1] = [...pts[0]];
          addStroke(pts, line);
        } catch (e) { if (e.message.startsWith("line ")) throw e; fail(e.message, line); }
      } else if (cmd === "R") {
        const x = readCoord(cmd, line), y = readCoord(cmd, line);
        const w = readNumber(cmd, line), h = readNumber(cmd, line);
        const r = optionalNumber(0, cmd, line);
        if (w <= 0 || h <= 0) fail("invalid rectangle: width and height must be positive", line);
        if (r < 0 || r > Math.min(w, h) / 2) fail("invalid rectangle: corner radius must be between 0 and half the shorter side", line);
        try {
          num(w, "rectangle width"); num(h, "rectangle height");
          let pts;
          if (r === 0) {
            pts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
          } else {
            pts = [
              ...arcPoints(x + w - r, y + r, r, r, 0, -Math.PI / 2, 0, tolerance),
              ...arcPoints(x + w - r, y + h - r, r, r, 0, 0, Math.PI / 2, tolerance),
              ...arcPoints(x + r, y + h - r, r, r, 0, Math.PI / 2, Math.PI, tolerance),
              ...arcPoints(x + r, y + r, r, r, 0, Math.PI, Math.PI * 1.5, tolerance),
            ];
            pts.push([...pts[0]]);
          }
          const rect = addStroke(pts, line, r === 0);
          if (r > 0) {
            // Straight edges run between the corner arcs.
            for (let k = 1; k < rect.points.length; k++) {
              const [ax, ay] = rect.points[k - 1], [bx, by] = rect.points[k];
              const onHorizontal = (ay === y || ay === y + h) && ay === by && Math.abs(bx - ax) > 1e-9;
              const onVertical = (ax === x || ax === x + w) && ax === bx && Math.abs(by - ay) > 1e-9;
              rect.straight[k - 1] = onHorizontal || onVertical;
            }
          }
        } catch (e) { if (e.message.startsWith("line ")) throw e; fail(e.message, line); }
      } else if (cmd === "A") {
        const x1 = readCoord(cmd, line), y1 = readCoord(cmd, line);
        const x2 = readCoord(cmd, line), y2 = readCoord(cmd, line);
        const length = Math.hypot(x2 - x1, y2 - y1);
        if (length === 0) fail("invalid arrow: start and end must differ", line);
        const head = optionalNumber(Math.min(16, length / 3), cmd, line);
        if (head <= 0) fail("invalid arrow: head size must be positive", line);
        try { num(head, "arrow head size"); } catch (e) { fail(e.message, line); }
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const wing = (d) => [x2 - head * Math.cos(angle + d), y2 - head * Math.sin(angle + d)];
        addStroke([[x1, y1], [x2, y2]], line, true);
        addStroke([wing(Math.PI / 6), [x2, y2], wing(-Math.PI / 6)], line, true);
      } else if (cmd === "T") {
        const x = readCoord(cmd, line), y = readCoord(cmd, line);
        const size = readNumber(cmd, line);
        if (size <= 0) fail("invalid text size: must be positive", line);
        try { num(size, "text size"); } catch (e) { fail(e.message, line); }
        const text = tokens[index++];
        if (!text || text.type !== "string") fail("malformed T: expected a double-quoted string", line);
        try {
          for (const pts of textStrokes(x, y, size, text.value)) addStroke(pts, line, true);
        } catch (e) { if (e.message.startsWith("line ")) throw e; fail(e.message, line); }
      }
      noExtra(cmd);
      finishOverride(line);
      continue;
    }

    finishOverride(line);

    if (STYLES.has(cmd)) {
      layers.get(layer)[cmd] = readStyle(cmd, line);
      noExtra(cmd);
    } else if (cmd === "layer") {
      const name = tokens[index++];
      if (!name || name.type !== "word" || !/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(name.value)) {
        fail("malformed layer: expected a layer name", line);
      }
      if (!layers.has(name.value)) {
        if (layers.size >= 64) fail("too many layers (maximum 64)", line);
        layers.set(name.value, { ...layers.get(layer) });
      }
      layer = name.value;
    } else if (cmd === "transform") {
      const type = tokens[index++];
      if (!type || type.type !== "word") fail("malformed transform: expected translate, scale, rotate or fit", line);
      const values = [];
      while (peek()?.type === "number") values.push(tokens[index++].value);
      try { internalTransforms.push(validateTransform({ type: type.value, values })); }
      catch (e) { fail(e.message, line); }
      if (internalTransforms.length > 32) fail("too many transforms (maximum 32)", line);
    } else {
      fail(`unknown command: ${cmd}`, line);
    }
  }
  endPath();
  finishOverride(currentLine());
  return { strokes, transforms: [...internalTransforms, ...transforms] };

}

// Excalidraw renders freedraw strokes with perfect-freehand, which eases the
// pen toward each input point (streamline) and draws quadratic curves between
// the eased points. Sparse polylines therefore bow away from straight edges and
// cut sharp corners. Densifying straight edges and pinning sharp corners keeps
// the rendered stroke on the intended geometry.
const CRISP = Object.freeze({
  step: 8,            // target spacing between points on a straight edge, canvas units
  minStraightLength: 1.5, // shorter straight edges keep their two endpoints
  cornerAngle: Math.PI / 6, // turns sharper than 30 degrees are pinned as corners
  cornerRepeats: 3,   // extra copies of a corner vertex so the eased pen reaches it
});

const samePoint = (a, b) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;

function turnAngle(a, b, c) {
  const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
  if ((ux === 0 && uy === 0) || (vx === 0 && vy === 0)) return 0;
  return Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
}

function crispStroke(stroke, step, repeats) {
  const pts = [];
  const flags = [];
  stroke.points.forEach((p, i) => {
    if (pts.length && samePoint(pts[pts.length - 1], p)) {
      // Drop duplicates from the source but keep a straight mark if either side had one.
      if (i > 0 && stroke.straight?.[i - 1]) flags[flags.length - 1] = true;
      return;
    }
    if (pts.length) flags.push(Boolean(stroke.straight?.[i - 1]));
    pts.push(p);
  });
  if (pts.length < 2) return pts.map((p) => [...p]);
  const closed = pts.length > 3 && samePoint(pts[0], pts[pts.length - 1]);
  const out = [[...pts[0]]];
  const corner = (i) => {
    // Vertex i joins segment i-1 and segment i; closed strokes wrap around.
    let prev;
    if (i === 0) {
      if (!closed) return false;
      prev = pts[pts.length - 2];
    } else prev = pts[i - 1];
    const next = i + 1 < pts.length ? pts[i + 1] : null;
    if (!next) return false;
    return turnAngle(prev, pts[i], next) > CRISP.cornerAngle;
  };
  if (corner(0)) for (let k = 0; k < repeats; k++) out.push([...pts[0]]);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let pieces = Math.max(1, Math.ceil(len / step));
    if (flags[i - 1] && len >= CRISP.minStraightLength) pieces = Math.max(pieces, 3);
    for (let k = 1; k < pieces; k++) {
      out.push([a[0] + ((b[0] - a[0]) * k) / pieces, a[1] + ((b[1] - a[1]) * k) / pieces]);
    }
    out.push([...b]);
    if (i < pts.length - 1 && corner(i)) for (let k = 0; k < repeats; k++) out.push([...b]);
  }
  // A closed stroke ends exactly on its start, which the renderer keeps exactly.
  if (closed && corner(0)) for (let k = 0; k < repeats; k++) out.push([...pts[0]]);
  return out;
}

function crispStrokes(strokes) {
  let step = CRISP.step;
  let repeats = CRISP.cornerRepeats;
  for (let attempt = 0; attempt < 8; attempt++) {
    const result = strokes.map((s) => crispStroke(s, step, repeats));
    const total = result.reduce((n, pts) => n + pts.length, 0);
    if (total <= LIMITS.totalPoints && result.every((pts) => pts.length <= LIMITS.pointsPerStroke)) {
      return strokes.map((s, i) => {
        const { straight, ...rest } = s;
        return { ...rest, points: result[i] };
      });
    }
    // Stay within the point budgets by sampling less densely.
    if (repeats > 1) repeats--;
    else step *= 1.5;
  }
  return strokes.map(({ straight, ...rest }) => rest);
}

export function compileSketch(source, options = {}) {
  const tokens = tokenize(source);
  const transforms = options.transforms ?? [];
  transforms.forEach(validateTransform);
  const tolerance = options.tolerance ?? 0.35;
  num(tolerance, "tolerance", 0.01, 100);

  const first = compileOnce(tokens, transforms, tolerance);
  const { magnification } = applyTransforms(first.strokes, first.transforms);
  let chosen = first;
  if (magnification > 1.5) {
    // Resample more finely when the drawing is enlarged, without exceeding budgets.
    const refined = Math.max(0.01, tolerance / magnification);
    if (refined < tolerance) {
      try {
        chosen = compileOnce(tokens, transforms, refined);
        const probe = finalizeStrokes(chosen.strokes, chosen.transforms);
        crispStrokes(probe.strokes.map((s, i) => ({ ...s, straight: chosen.strokes[i].straight })));
      } catch {
        chosen = first;
      }
    }
  }
  const payload = finalizeStrokes(chosen.strokes, chosen.transforms);
  // Densify after transforms so spacing is measured in final canvas units.
  const tagged = payload.strokes.map((s, i) => ({ ...s, straight: chosen.strokes[i].straight }));
  return finalizeStrokes(crispStrokes(tagged), []);
}
