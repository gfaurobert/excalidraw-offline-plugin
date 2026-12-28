// Offline centerline tracing for clean line-art images.
import { decodeImageFile, normalizeImage } from "./image-decode.mjs";
import {
  LIMITS, num, styleValue, outputStyle, dist, simplify,
  applyTransforms, finalizeStrokes, serializePayload, validateTransform,
} from "./stroke-common.mjs";

const DIRS = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];

function lengthOf(points) {
  let n = 0;
  for (let i = 1; i < points.length; i++) n += dist(points[i - 1], points[i]);
  return n;
}

function binarize(image, threshold, invert) {
  const { width: w, height: h, data } = image;
  const W = w + 2, H = h + 2;
  const mask = new Uint8Array(W * H);
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const a = data[i + 3] / 255;
      const bg = invert ? 0 : 255;
      const r = data[i] * a + bg * (1 - a);
      const g = data[i + 1] * a + bg * (1 - a);
      const b = data[i + 2] * a + bg * (1 - a);
      const p = y * w + x;
      rgb[p * 3] = Math.round(r);
      rgb[p * 3 + 1] = Math.round(g);
      rgb[p * 3 + 2] = Math.round(b);
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      // Saturated light colors such as yellow are also ink.
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      let ink;
      if (invert) ink = a > 0 && (255 - lum <= threshold || (chroma > 80 && lum > 80));
      else ink = a > 0 && (lum <= threshold || (chroma > 80 && Math.min(r, g, b) <= threshold));
      if (ink) mask[(y + 1) * W + x + 1] = 1;
    }
  }
  return { mask, W, H, rgb };
}

function removeNoise(mask, W, minNoise) {
  if (minNoise <= 1) return;
  const seen = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  const offsets = [-W, -W + 1, 1, W + 1, W, W - 1, -1, -W - 1];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    let head = 0, tail = 0;
    queue[tail++] = i;
    seen[i] = 1;
    while (head < tail) {
      const p = queue[head++];
      for (const o of offsets) {
        const q = p + o;
        if (mask[q] && !seen[q]) {
          seen[q] = 1;
          queue[tail++] = q;
        }
      }
    }
    if (tail < minNoise) for (let k = 0; k < tail; k++) mask[queue[k]] = 0;
  }
}

// Zhang-Suen thinning reduces thick ink to one-pixel centerlines.
function thin(mask, W) {
  let active = [];
  for (let i = 0; i < mask.length; i++) if (mask[i]) active.push(i);
  const remove = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (let step = 0; step < 2; step++) {
      remove.length = 0;
      for (const p of active) {
        if (!mask[p]) continue;
        const p2 = mask[p - W], p3 = mask[p - W + 1], p4 = mask[p + 1], p5 = mask[p + W + 1];
        const p6 = mask[p + W], p7 = mask[p + W - 1], p8 = mask[p - 1], p9 = mask[p - W - 1];
        const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
        if (b < 2 || b > 6) continue;
        const transitions =
          (!p2 && p3) + (!p3 && p4) + (!p4 && p5) + (!p5 && p6) +
          (!p6 && p7) + (!p7 && p8) + (!p8 && p9) + (!p9 && p2);
        if (transitions !== 1) continue;
        if (step === 0) {
          if ((p2 && p4 && p6) || (p4 && p6 && p8)) continue;
        } else {
          if ((p2 && p4 && p8) || (p2 && p6 && p8)) continue;
        }
        remove.push(p);
      }
      if (remove.length) {
        changed = true;
        for (const p of remove) mask[p] = 0;
      }
    }
    active = active.filter((p) => mask[p]);
  }
  return active;
}

function extractChains(mask, W, active) {
  const offsets = DIRS.map(([x, y]) => y * W + x);
  const adjacency = new Map();
  for (const p of active) {
    const ns = [];
    for (let d = 0; d < 8; d++) {
      const q = p + offsets[d];
      if (!mask[q]) continue;
      if (d % 2 === 1) {
        // Skip diagonal shortcuts around an orthogonal connection.
        const [dx, dy] = DIRS[d];
        if (mask[p + dx] || mask[p + dy * W]) continue;
      }
      ns.push(d);
    }
    adjacency.set(p, ns);
  }

  const used = new Map();
  const isUsed = (p, d) => ((used.get(p) || 0) & (1 << d)) !== 0;
  const mark = (p, d) => {
    used.set(p, (used.get(p) || 0) | (1 << d));
    const q = p + offsets[d];
    used.set(q, (used.get(q) || 0) | (1 << ((d + 4) % 8)));
  };
  const point = (p) => [(p % W) - 1, Math.floor(p / W) - 1];
  const chains = [];

  function walk(start, direction) {
    const pixels = [start];
    let p = start, d = direction;
    while (true) {
      mark(p, d);
      p += offsets[d];
      pixels.push(p);
      const ns = adjacency.get(p);
      if (ns.length !== 2 || p === start) break;
      const next = ns.find((n) => !isUsed(p, n));
      if (next === undefined) break;
      d = next;
    }
    chains.push({
      points: pixels.map(point),
      a: start,
      b: p,
      startDegree: adjacency.get(start).length,
      endDegree: adjacency.get(p).length,
    });
  }

  for (const p of active) {
    const ns = adjacency.get(p);
    if (ns.length === 2) continue;
    for (const d of ns) if (!isUsed(p, d)) walk(p, d);
  }
  for (const p of active) {
    for (const d of adjacency.get(p)) if (!isUsed(p, d)) walk(p, d);
  }
  return chains;
}

function tangent(points, atEnd) {
  const pts = atEnd ? points : null;
  const n = points.length;
  const origin = atEnd ? points[n - 1] : points[0];
  let target = origin;
  let traveled = 0;
  for (let k = 1; k < n; k++) {
    const prev = pts ? points[n - k] : points[k - 1];
    target = pts ? points[n - 1 - k] : points[k];
    traveled += dist(prev, target);
    if (traveled >= 8) break;
  }
  const dx = target[0] - origin[0], dy = target[1] - origin[1];
  const len = Math.hypot(dx, dy) || 1;
  return [dx / len, dy / len];
}

function colorDistance(a, b) {
  if (!a || !b) return 0;
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// Join branches that continue smoothly through a junction.
function joinChains(chains, colored) {
  const ends = new Map();
  chains.forEach((c, i) => {
    if (c.a === c.b) return; // closed loop
    for (const side of [0, 1]) {
      const node = side === 0 ? c.a : c.b;
      if (!ends.has(node)) ends.set(node, []);
      ends.get(node).push({ i, side });
    }
  });

  const links = new Map();
  const key = (i, side) => i * 2 + side;
  for (const list of ends.values()) {
    const pairs = [];
    for (let x = 0; x < list.length; x++) {
      for (let y = x + 1; y < list.length; y++) {
        const u = list[x], v = list[y];
        const cu = chains[u.i], cv = chains[v.i];
        if (colored && colorDistance(cu.rgb, cv.rgb) > 100) continue;
        const tu = tangent(cu.points, u.side === 1);
        const tv = tangent(cv.points, v.side === 1);
        // Opposite outgoing tangents mean a straight continuation.
        const dot = tu[0] * tv[0] + tu[1] * tv[1];
        if (list.length === 2 || dot < -0.35) pairs.push({ u, v, dot });
      }
    }
    pairs.sort((a, b) => a.dot - b.dot);
    for (const { u, v } of pairs) {
      const ku = key(u.i, u.side), kv = key(v.i, v.side);
      if (links.has(ku) || links.has(kv)) continue;
      links.set(ku, v);
      links.set(kv, u);
    }
  }

  const visited = new Uint8Array(chains.length);
  const result = [];

  function build(startIndex, startSide) {
    // Traverse starting from startSide of startIndex toward the other side.
    let i = startIndex;
    let enter = startSide;
    const points = [];
    const first = chains[i];
    let last = first;
    let exit = 1 - enter;
    while (!visited[i]) {
      visited[i] = 1;
      const c = chains[i];
      const pts = enter === 0 ? c.points : [...c.points].reverse();
      for (let k = points.length ? 1 : 0; k < pts.length; k++) points.push(pts[k]);
      last = c;
      exit = 1 - enter;
      const next = links.get(key(i, exit));
      if (!next) break;
      i = next.i;
      enter = next.side;
    }
    return {
      points,
      rgb: first.rgb,
      weight: first.weight,
      last,
    };
  }

  // Start at unlinked ends so open paths are assembled in one pass.
  chains.forEach((c, i) => {
    if (visited[i]) return;
    for (const side of [0, 1]) {
      if (!visited[i] && !links.has(key(i, side))) result.push(build(i, side));
    }
  });
  chains.forEach((c, i) => {
    if (!visited[i]) result.push(build(i, 0));
  });
  return result.map(({ points, rgb }) => ({ points, rgb }));
}

// Bridge small gaps across clusters of junction pixels.
function bridgeJunctions(paths, colored) {
  const ends = [];
  paths.forEach((p, i) => {
    if (dist(p.points[0], p.points[p.points.length - 1]) < 1e-6) return;
    for (const side of [0, 1]) {
      ends.push({
        i, side,
        point: side === 0 ? p.points[0] : p.points[p.points.length - 1],
        tangent: tangent(p.points, side === 1),
      });
    }
  });
  const cell = 4;
  const grid = new Map();
  ends.forEach((e, k) => {
    const key = Math.floor(e.point[0] / cell) + "," + Math.floor(e.point[1] / cell);
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(k);
  });
  const pairs = [];
  ends.forEach((e, k) => {
    const gx = Math.floor(e.point[0] / cell), gy = Math.floor(e.point[1] / cell);
    for (let y = gy - 1; y <= gy + 1; y++) {
      for (let x = gx - 1; x <= gx + 1; x++) {
        for (const j of grid.get(x + "," + y) || []) {
          if (j <= k) continue;
          const f = ends[j];
          const d = dist(e.point, f.point);
          if (d > cell) continue;
          if (colored && colorDistance(paths[e.i].rgb, paths[f.i].rgb) > 100) continue;
          const dot = e.tangent[0] * f.tangent[0] + e.tangent[1] * f.tangent[1];
          if (dot > -0.5) continue;
          if (d > 0.5) {
            const vx = (f.point[0] - e.point[0]) / d, vy = (f.point[1] - e.point[1]) / d;
            if (e.tangent[0] * vx + e.tangent[1] * vy < 0) continue;
            if (-f.tangent[0] * vx - f.tangent[1] * vy < 0) continue;
          }
          pairs.push({ k, j, score: d / cell - dot });
        }
      }
    }
  });
  pairs.sort((a, b) => a.score - b.score);
  const nodes = paths.map(() => [null, null]);
  let next = 0;
  const used = new Set();
  for (const { k, j } of pairs) {
    if (used.has(k) || used.has(j)) continue;
    used.add(k); used.add(j);
    const e = ends[k], f = ends[j];
    const id = next++;
    nodes[e.i][e.side] = id;
    nodes[f.i][f.side] = id;
  }
  const chains = paths.map((p, i) => {
    if (dist(p.points[0], p.points[p.points.length - 1]) < 1e-6) {
      const id = next++;
      return { ...p, a: id, b: id };
    }
    return {
      ...p,
      a: nodes[i][0] ?? next++,
      b: nodes[i][1] ?? next++,
    };
  });
  return joinChains(chains, colored).map((p) => {
    const points = [];
    for (const pt of p.points) {
      if (!points.length || dist(points[points.length - 1], pt) > 1e-6) points.push(pt);
    }
    return { ...p, points };
  });
}

function smooth(points) {
  if (points.length < 3) return points.map((p) => [...p]);
  const closed = dist(points[0], points[points.length - 1]) < 1e-6;
  let pts = points.map((p) => [...p]);
  for (let pass = 0; pass < 2; pass++) {
    const n = pts.length;
    const out = pts.map((p) => [...p]);
    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) continue;
      if (closed && i === n - 1) continue;
      const prev = pts[i === 0 ? n - 2 : i - 1];
      const next = pts[i + 1];
      out[i] = [(prev[0] + 2 * pts[i][0] + next[0]) / 4, (prev[1] + 2 * pts[i][1] + next[1]) / 4];
    }
    if (closed) out[n - 1] = [...out[0]];
    pts = out;
  }
  return pts;
}

function nearestOrder(items, start = null) {
  const remaining = items.slice();
  const out = [];
  let pen = start;
  if (!pen && remaining.length) {
    // Begin at the top-left-most endpoint.
    let best = 0, bestScore = Infinity, reverse = false;
    remaining.forEach((s, i) => {
      const a = s.points[0], b = s.points[s.points.length - 1];
      const sa = a[0] + a[1], sb = b[0] + b[1];
      if (sa < bestScore) { bestScore = sa; best = i; reverse = false; }
      if (sb < bestScore) { bestScore = sb; best = i; reverse = true; }
    });
    const [s] = remaining.splice(best, 1);
    if (reverse) s.points.reverse();
    out.push(s);
    pen = s.points[s.points.length - 1];
  }
  while (remaining.length) {
    let best = 0, bestD = Infinity, reverse = false;
    for (let i = 0; i < remaining.length; i++) {
      const pts = remaining[i].points;
      const a = dist(pen, pts[0]), b = dist(pen, pts[pts.length - 1]);
      if (a < bestD) { bestD = a; best = i; reverse = false; }
      if (b < bestD) { bestD = b; best = i; reverse = true; }
    }
    const [s] = remaining.splice(best, 1);
    if (reverse) s.points.reverse();
    out.push(s);
    pen = s.points[s.points.length - 1];
  }
  return out;
}

function orderStrokes(items, order) {
  if (order === "none" || items.length < 2) return items;
  if (order === "travel") return nearestOrder(items);
  const lengths = items.map((s) => lengthOf(s.points)).sort((a, b) => b - a);
  // Use a high percentile so one unusually long contour does not dominate.
  const reference = lengths[Math.min(lengths.length - 1, Math.floor(lengths.length * 0.1))];
  const major = [], medium = [], detail = [];
  for (const s of items) {
    const len = lengthOf(s.points);
    if (len >= reference * 0.65) major.push(s);
    else if (len >= reference * 0.25) medium.push(s);
    else detail.push(s);
  }
  const out = [];
  for (const group of [major, medium, detail]) {
    const last = out.length ? out[out.length - 1].points.at(-1) : null;
    out.push(...nearestOrder(group, last));
  }
  return out;
}

function hex(rgb) {
  return "#" + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
}

function sampleColor(points, image, rgb) {
  // Prefer strongly inked pixels; take a median per channel.
  const samples = [];
  const step = Math.max(1, Math.floor(points.length / 64));
  for (let i = 0; i < points.length; i += step) {
    const x = Math.round(points[i][0]), y = Math.round(points[i][1]);
    const p = (y * image.width + x) * 3;
    samples.push([rgb[p], rgb[p + 1], rgb[p + 2]]);
  }
  return [0, 1, 2].map((c) => {
    const values = samples.map((s) => s[c]).sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)];
  });
}

export function traceRaster(source, options = {}) {
  const threshold = num(options.threshold ?? 160, "threshold", 0, 255);
  const minNoise = num(options.minNoise ?? 8, "min noise", 0, 100000);
  const tolerance = num(options.simplify ?? 0.8, "simplify", 0, 100);
  const maxStrokes = num(options.maxStrokes ?? LIMITS.strokes, "max strokes", 1, LIMITS.strokes);
  const maxPoints = num(options.maxPoints ?? LIMITS.totalPoints, "max points", 2, LIMITS.totalPoints);
  if (!Number.isInteger(minNoise) || !Number.isInteger(maxStrokes) || !Number.isInteger(maxPoints)) {
    throw new Error("noise and budget limits must be integers");
  }
  const order = options.order ?? "artist";
  if (!["artist", "travel", "none"].includes(order)) throw new Error("invalid order: expected artist, travel or none");
  const style = options.style ?? {};
  for (const [k, v] of Object.entries(style)) styleValue(k, v);
  if (options.colors && style.color !== undefined) throw new Error("--colors and --color cannot be combined");
  const transforms = options.transforms ?? [];
  transforms.forEach(validateTransform);

  const invert = Boolean(options.invert);
  const image = normalizeImage(source, invert);
  const { mask, W, rgb } = binarize(image, threshold, invert);
  removeNoise(mask, W, minNoise);
  const active = thin(mask, W);
  let chains = extractChains(mask, W, active);

  // Remove short terminal spurs created by thinning at junctions.
  chains = chains.filter((c) => {
    const spur =
      (c.startDegree === 1 && c.endDegree >= 3) ||
      (c.endDegree === 1 && c.startDegree >= 3);
    return !(spur && lengthOf(c.points) <= 5);
  });

  for (const c of chains) {
    if (options.colors) c.rgb = sampleColor(c.points, image, rgb);
  }
  let paths = bridgeJunctions(joinChains(chains, Boolean(options.colors)), Boolean(options.colors));
  paths = paths.filter((p) => p.points.length >= 2 && lengthOf(p.points) > 0);

  const warnings = [];
  let dropped = 0;
  const dropShortest = (count) => {
    if (count <= 0) return;
    const ranked = paths.map((p, i) => ({ i, len: lengthOf(p.points) })).sort((a, b) => a.len - b.len || a.i - b.i);
    const remove = new Set(ranked.slice(0, count).map((r) => r.i));
    paths = paths.filter((_, i) => !remove.has(i));
    dropped += remove.size;
  };
  if (paths.length > maxStrokes) dropShortest(paths.length - maxStrokes);

  paths = paths.map((p) => ({ ...p, points: smooth(p.points) }));
  let currentTolerance = tolerance;
  let simplified;
  for (let attempt = 0; ; attempt++) {
    simplified = paths.map((p) => ({ ...p, points: simplify(p.points, currentTolerance) }));
    const total = simplified.reduce((n, p) => n + p.points.length, 0);
    const tooLong = simplified.some((p) => p.points.length > LIMITS.pointsPerStroke);
    if ((total <= maxPoints && !tooLong) || attempt >= 12) break;
    currentTolerance = Math.max(0.25, currentTolerance * 1.6);
  }

  // If simplification alone cannot meet the budget, retain the longest strokes.
  paths = simplified;
  let total = paths.reduce((n, p) => n + p.points.length, 0);
  if (total > maxPoints || paths.some((p) => p.points.length > LIMITS.pointsPerStroke)) {
    // Uniformly resample only paths that remain too long.
    paths = paths.map((p) => {
      if (p.points.length <= LIMITS.pointsPerStroke) return p;
      const pts = [];
      for (let i = 0; i < LIMITS.pointsPerStroke; i++) {
        pts.push(p.points[Math.round(i * (p.points.length - 1) / (LIMITS.pointsPerStroke - 1))]);
      }
      return { ...p, points: pts };
    });
    const ranked = paths.map((p, i) => ({ i, len: lengthOf(p.points) })).sort((a, b) => b.len - a.len || a.i - b.i);
    const keep = new Set();
    total = 0;
    for (const r of ranked) {
      const n = paths[r.i].points.length;
      if (total + n <= maxPoints) { keep.add(r.i); total += n; }
    }
    dropped += paths.length - keep.size;
    paths = paths.filter((_, i) => keep.has(i));
  }

  paths = orderStrokes(paths, order);
  const sx = source.width / image.width, sy = source.height / image.height;
  let strokes = paths.map((p) => {
    const st = { ...style };
    if (options.colors && p.rgb) st.color = hex(p.rgb);
    return {
      points: p.points.map(([x, y]) => [x * sx, y * sy]),
      ...outputStyle(st),
    };
  });

  // Keep the serialized request below the control socket limit.
  let payload;
  while (true) {
    const transformed = applyTransforms(strokes, transforms).strokes;
    if (serializePayload({ strokes: transformed }) <= LIMITS.payloadBytes - 1024) {
      payload = finalizeStrokes(strokes, transforms, { allowEmpty: true });
      break;
    }
    // Remove the shortest remaining stroke.
    let shortest = 0;
    for (let i = 1; i < strokes.length; i++) {
      if (lengthOf(strokes[i].points) < lengthOf(strokes[shortest].points)) shortest = i;
    }
    strokes.splice(shortest, 1);
    dropped++;
  }
  if (dropped) warnings.push("reduced detail to fit stroke and point limits; omitted " + dropped + " shorter strokes");
  return { payload, warnings };
}

export function traceImageFile(file, options = {}) {
  return traceRaster(decodeImageFile(file), options);
}
