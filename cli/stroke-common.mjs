// Shared validation and geometry for live-drawing compilers.
// Keep these limits in sync with host/src/exoff_limits.h.
export const LIMITS = Object.freeze({
  strokes: 500,
  pointsPerStroke: 4096,
  totalPoints: 32768,
  coordinate: 1000000,
  minWidth: 0.25,
  maxWidth: 64,
  minOpacity: 0,
  maxOpacity: 100,
  minRoughness: 0,
  maxRoughness: 3,
  durationMs: 120000,
  pauseMs: 5000,
  payloadBytes: 1024 * 1024,
  // Largest drawing accepted for chunked upload (each chunk stays below payloadBytes).
  assembledBytes: 8 * 1024 * 1024,
});

export function num(value, name, min = -LIMITS.coordinate, max = LIMITS.coordinate) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`invalid ${name}: expected a finite number, got ${String(value)}`);
  }
  if (value < min || value > max) {
    throw new Error(`invalid ${name}: ${value} is out of bounds [${min}, ${max}]`);
  }
  return value;
}

export function color(value) {
  if (typeof value !== "string" ||
      !(value === "transparent" || /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(value))) {
    throw new Error(`invalid color: ${JSON.stringify(value)} (expected a hex color or transparent)`);
  }
  return value;
}

export function styleValue(key, value) {
  switch (key) {
    case "color": return color(value);
    case "width": return num(value, "width", LIMITS.minWidth, LIMITS.maxWidth);
    case "opacity": return num(value, "opacity", LIMITS.minOpacity, LIMITS.maxOpacity);
    case "roughness": return num(value, "roughness", LIMITS.minRoughness, LIMITS.maxRoughness);
    case "pressure":
      if (typeof value !== "boolean") throw new Error("invalid pressure: expected on or off");
      return value;
    default: throw new Error(`unknown style: ${key}`);
  }
}

export function outputStyle(style) {
  const out = {};
  if (style.color !== undefined) out.strokeColor = style.color;
  out.strokeWidth = style.width ?? 2;
  out.opacity = style.opacity ?? 100;
  out.roughness = style.roughness ?? 0;
  out.simulatePressure = style.pressure ?? false;
  return out;
}

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function segmentDistance(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  if (len === 0) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

export function bounds(strokes) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of strokes) {
    for (const [x, y] of s.points) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

export function checkPoint(p) {
  num(p[0], "x coordinate");
  num(p[1], "y coordinate");
  return p;
}

export function validateTransform(t) {
  if (!t || typeof t !== "object") throw new Error("invalid transform");
  const a = t.values;
  if (!Array.isArray(a)) throw new Error("invalid transform values");
  switch (t.type) {
    case "translate":
      if (a.length !== 2) throw new Error("translate requires dx and dy");
      a.forEach((v) => num(v, "translate"));
      break;
    case "scale":
      if (a.length < 1 || a.length > 2) throw new Error("scale requires one or two factors");
      a.forEach((v) => {
        num(v, "scale", -10000, 10000);
        if (v === 0) throw new Error("invalid scale: factor must not be zero");
      });
      break;
    case "rotate":
      if (a.length !== 1) throw new Error("rotate requires an angle in degrees");
      num(a[0], "rotate", -360000, 360000);
      break;
    case "fit":
      if (a.length !== 4) throw new Error("fit requires x, y, width and height");
      a.forEach((v) => num(v, "fit"));
      if (a[2] <= 0 || a[3] <= 0) throw new Error("invalid fit: width and height must be positive");
      num(a[0] + a[2], "fit right edge");
      num(a[1] + a[3], "fit bottom edge");
      break;
    default:
      throw new Error(`unknown transform: ${t.type}`);
  }
  return t;
}

// Returns the largest linear magnification applied, used to refine curve sampling.
export function applyTransforms(strokes, transforms) {
  let result = strokes;
  let magnification = 1;
  for (const t of transforms) {
    validateTransform(t);
    let map;
    const a = t.values;
    if (t.type === "translate") {
      map = ([x, y]) => [x + a[0], y + a[1]];
    } else if (t.type === "scale") {
      const sx = a[0], sy = a[1] ?? a[0];
      magnification *= Math.max(Math.abs(sx), Math.abs(sy));
      map = ([x, y]) => [x * sx, y * sy];
    } else if (t.type === "rotate") {
      const r = (a[0] * Math.PI) / 180;
      const c = Math.cos(r), s = Math.sin(r);
      map = ([x, y]) => [x * c - y * s, x * s + y * c];
    } else if (t.type === "fit") {
      if (result.length === 0) continue;
      const b = bounds(result);
      const sx = b.width > 0 ? a[2] / b.width : Infinity;
      const sy = b.height > 0 ? a[3] / b.height : Infinity;
      const k = Number.isFinite(Math.min(sx, sy)) ? Math.min(sx, sy) : 1;
      magnification *= k;
      const ox = a[0] + (a[2] - b.width * k) / 2;
      const oy = a[1] + (a[3] - b.height * k) / 2;
      map = ([x, y]) => [
        Math.max(a[0], Math.min(a[0] + a[2], ox + (x - b.minX) * k)),
        Math.max(a[1], Math.min(a[1] + a[3], oy + (y - b.minY) * k)),
      ];
    }
    result = result.map((s) => ({ ...s, points: s.points.map((p) => checkPoint(map(p))) }));
  }
  return { strokes: result, magnification };
}

export function validateStrokes(strokes, { allowEmpty = false } = {}) {
  if (!Array.isArray(strokes)) throw new Error("strokes must be an array");
  if (strokes.length === 0 && !allowEmpty) throw new Error("sketch contains no drawable strokes");
  if (strokes.length > LIMITS.strokes) throw new Error(`stroke count exceeds limit of ${LIMITS.strokes}`);
  let total = 0;
  strokes.forEach((s, i) => {
    if (!s || !Array.isArray(s.points) || s.points.length === 0) {
      throw new Error(`stroke ${i + 1} has no points`);
    }
    if (s.points.length > LIMITS.pointsPerStroke) {
      throw new Error(`stroke ${i + 1} exceeds limit of ${LIMITS.pointsPerStroke} points per stroke`);
    }
    total += s.points.length;
    if (total > LIMITS.totalPoints) throw new Error(`total stroke points exceed limit of ${LIMITS.totalPoints}`);
    for (const p of s.points) {
      if (!Array.isArray(p) || p.length !== 2) throw new Error(`stroke ${i + 1} has an invalid point`);
      checkPoint(p);
    }
    if (s.strokeColor !== undefined) color(s.strokeColor);
    if (s.strokeWidth !== undefined) styleValue("width", s.strokeWidth);
    if (s.opacity !== undefined) styleValue("opacity", s.opacity);
    if (s.roughness !== undefined) styleValue("roughness", s.roughness);
  });
  return strokes;
}

export function serializePayload(payload) {
  // Reserve room for the control command and request id added by live-draw.
  const line = JSON.stringify({ cmd: "draw-strokes", requestId: "00000000-0000-0000-0000-000000000000", ...payload }) + "\n";
  return Buffer.byteLength(line, "utf8");
}

export function finalizeStrokes(strokes, transforms = [], options = {}) {
  let { strokes: result } = applyTransforms(strokes, transforms);
  const last = transforms[transforms.length - 1];
  const round = (v) => {
    const r = Math.round(v * 1000) / 1000;
    return r === 0 ? 0 : r;
  };
  result = result.map((s) => ({
    ...s,
    points: s.points.map(([x, y]) => {
      let p = [round(x), round(y)];
      if (last?.type === "fit") {
        const [fx, fy, fw, fh] = last.values;
        // Keep rounded points inside the requested box.
        if (p[0] < fx) p[0] = Math.ceil(fx * 1000) / 1000;
        if (p[1] < fy) p[1] = Math.ceil(fy * 1000) / 1000;
        if (p[0] > fx + fw) p[0] = Math.floor((fx + fw) * 1000) / 1000;
        if (p[1] > fy + fh) p[1] = Math.floor((fy + fh) * 1000) / 1000;
        // A box narrower than the rounding grid can only be represented exactly.
        if (p[0] < fx || p[0] > fx + fw) p[0] = x;
        if (p[1] < fy || p[1] > fy + fh) p[1] = y;
      }
      return p;
    }),
  }));
  validateStrokes(result, options);
  const payload = { strokes: result };
  const bytes = serializePayload(payload);
  if (bytes > LIMITS.assembledBytes) {
    throw new Error(`drawing exceeds the 8 MiB assembled size limit (${bytes} bytes)`);
  }
  return payload;
}

export function simplify(points, tolerance) {
  if (points.length <= 2) return points.map((p) => [...p]);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  // A closed loop has identical endpoints; split it at the farthest point.
  if (dist(points[0], points[points.length - 1]) < 1e-9) {
    let far = 1, best = -1;
    for (let i = 1; i < points.length - 1; i++) {
      const d = dist(points[0], points[i]);
      if (d > best) { best = d; far = i; }
    }
    keep[far] = 1;
  }
  const anchors = [];
  for (let i = 0; i < points.length; i++) if (keep[i]) anchors.push(i);
  const stack = [];
  for (let i = 1; i < anchors.length; i++) stack.push([anchors[i - 1], anchors[i]]);
  while (stack.length) {
    const [a, b] = stack.pop();
    let max = tolerance, index = -1;
    for (let i = a + 1; i < b; i++) {
      const d = segmentDistance(points[i], points[a], points[b]);
      if (d > max) { max = d; index = i; }
    }
    if (index >= 0) {
      keep[index] = 1;
      stack.push([a, index], [index, b]);
    }
  }
  return points.filter((_, i) => keep[i]).map((p) => [...p]);
}
