import type { ExcalidrawElement, ExcalidrawFreeDrawElement } from "@excalidraw/excalidraw/element/types";

export type Point2D = readonly [number, number];

export interface RawStroke {
  points: readonly Point2D[];
  pressures?: readonly number[];
  strokeColor?: string;
  strokeWidth?: number;
  opacity?: number;
  roughness?: number;
  simulatePressure?: boolean;
}

export interface DrawStrokesJob {
  requestId?: string;
  strokes: readonly RawStroke[];
  mode?: "append" | "replace";
  durationMs?: number;
  pauseMs?: number;
  fitToContent?: boolean;
}

export interface StrokeTiming {
  startMs: number;
  endMs: number;
  arcLength: number;
  cumulativeLengths: readonly number[];
}

export interface PlaybackProgress {
  active: boolean;
  requestId?: string;
  completedStrokes: number;
  totalStrokes: number;
  currentStrokeIndex: number;
}

export interface StrokeBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type CaptureMode = "NEVER" | "IMMEDIATELY";

export interface StrokePlayerAdapter {
  getElements: () => readonly ExcalidrawElement[];
  updateElements: (elements: readonly ExcalidrawElement[], capture: CaptureMode) => void;
  fitBounds?: (bounds: StrokeBounds) => void;
  defaultStrokeColor: () => string;
  onProgress?: (progress: PlaybackProgress) => void;
  onFinished?: (result: { requestId?: string; completedStrokes: number; totalStrokes: number }) => void;
  onCancelled?: (result: { requestId?: string; completedStrokes: number; totalStrokes: number }) => void;
  now?: () => number;
  requestFrame?: (cb: (ts: number) => void) => number;
  cancelFrame?: (id: number) => void;
}

const DEFAULT_PAUSE_MS = 90;
const AUTO_PEN_SPEED_PX_PER_SEC = 650;
const MIN_STROKE_MS = 80;
const MAX_STROKE_MS = 1800;
const MAX_AUTO_DRAW_MS = 15000;
// Without an explicit --duration, keep all pen-lift pauses together within this budget
// so drawings with hundreds of strokes do not spend most of their time paused.
const MAX_AUTO_TOTAL_PAUSE_MS = 2000;
const MIN_EFFECTIVE_ARC_LENGTH = 20;

let idCounter = 0;

function generateElementId(): string {
  idCounter += 1;
  const rand = Math.floor(Math.random() * 0xffffffff)
    .toString(36)
    .padStart(6, "0");
  return `exoff-stroke-${Date.now().toString(36)}-${idCounter.toString(36)}-${rand}`;
}

function randomInt(): number {
  return Math.floor(Math.random() * 2147483647) + 1;
}

export function computeArcLengths(points: readonly Point2D[]): { cumulative: number[]; total: number } {
  if (points.length === 0) return { cumulative: [], total: 0 };
  const cumulative = new Array<number>(points.length);
  cumulative[0] = 0;
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const dx = points[i][0] - points[i - 1][0];
    const dy = points[i][1] - points[i - 1][1];
    total += Math.hypot(dx, dy);
    cumulative[i] = total;
  }
  return { cumulative, total };
}

export function sliceStrokeByProgress(
  points: readonly Point2D[],
  pressures: readonly number[] | undefined,
  progress: number,
  precomputed?: { cumulative: readonly number[]; total: number },
): { points: Point2D[]; pressures: number[] } {
  const clamped = Math.max(0, Math.min(1, progress));
  if (points.length === 0) return { points: [], pressures: [] };
  if (points.length === 1) {
    const [x, y] = points[0];
    const p0 = pressures && pressures.length > 0 ? pressures[0] : 0.5;
    return {
      points: [
        [x, y],
        [x + 0.01, y + 0.01],
      ],
      pressures: pressures ? [p0, p0] : [],
    };
  }
  if (clamped >= 1) {
    return {
      points: points.map(([x, y]) => [x, y] as Point2D),
      pressures: pressures ? [...pressures] : [],
    };
  }

  const { cumulative, total } = precomputed ?? computeArcLengths(points);
  if (total <= 0) {
    const p0 = pressures && pressures.length > 0 ? pressures[0] : 0.5;
    return {
      points: [points[0], points[points.length - 1]],
      pressures: pressures ? [p0, p0] : [],
    };
  }

  const targetDist = clamped * total;
  const outPoints: Point2D[] = [points[0]];
  const outPressures: number[] = pressures ? [pressures[0]] : [];

  for (let i = 1; i < points.length; i += 1) {
    const segEnd = cumulative[i];
    if (segEnd < targetDist) {
      outPoints.push(points[i]);
      if (pressures) outPressures.push(pressures[i]);
      continue;
    }
    const segStart = cumulative[i - 1];
    const segLen = segEnd - segStart;
    const t = segLen > 0 ? (targetDist - segStart) / segLen : 1;
    const x = points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t;
    const y = points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t;
    outPoints.push([x, y]);
    if (pressures) {
      const pr = pressures[i - 1] + (pressures[i] - pressures[i - 1]) * t;
      outPressures.push(pr);
    }
    break;
  }

  if (outPoints.length === 1) {
    outPoints.push([points[0][0] + 0.01, points[0][1] + 0.01]);
    if (pressures) outPressures.push(pressures[0]);
  }

  return { points: outPoints, pressures: outPressures };
}

export function buildFreeDrawElement(
  stroke: RawStroke,
  points: readonly Point2D[],
  pressures: readonly number[],
  meta: {
    id: string;
    seed: number;
    version: number;
    created: number;
    updated: number;
    defaultStrokeColor: string;
  },
): ExcalidrawFreeDrawElement {
  const safePoints: readonly Point2D[] =
    points.length === 1
      ? [points[0], [points[0][0] + 0.01, points[0][1] + 0.01]]
      : points;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of safePoints) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }

  const localPoints = safePoints.map(([x, y]) => [x - minX, y - minY] as unknown as ExcalidrawFreeDrawElement["points"][number]);
  const hasPressures = pressures.length === localPoints.length && pressures.length > 0;
  const simulatePressure = stroke.simulatePressure ?? !hasPressures;

  return {
    type: "freedraw",
    id: meta.id,
    x: minX,
    y: minY,
    width: Math.max(0.01, maxX - minX),
    height: Math.max(0.01, maxY - minY),
    angle: 0 as ExcalidrawFreeDrawElement["angle"],
    strokeColor: stroke.strokeColor ?? meta.defaultStrokeColor,
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: stroke.strokeWidth ?? 2,
    strokeStyle: "solid",
    roughness: stroke.roughness ?? 1,
    opacity: stroke.opacity ?? 100,
    roundness: null,
    seed: meta.seed,
    version: meta.version,
    versionNonce: randomInt(),
    index: null,
    isDeleted: false,
    groupIds: [],
    frameId: null,
    boundElements: null,
    updated: meta.updated,
    created: meta.created,
    link: null,
    locked: false,
    points: localPoints,
    pressures: hasPressures ? [...pressures] : [],
    simulatePressure,
    strokeOptions: {
      variability: "variable",
      streamline: 0.5,
    },
  };
}

export function computeJobBounds(strokes: readonly RawStroke[], padding = 32): StrokeBounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of strokes) {
    for (const [x, y] of stroke.points) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX)) {
    return { x: 0, y: 0, width: 100, height: 100 };
  }
  return {
    x: minX - padding,
    y: minY - padding,
    width: Math.max(1, maxX - minX) + padding * 2,
    height: Math.max(1, maxY - minY) + padding * 2,
  };
}

export function scheduleStrokes(
  strokes: readonly RawStroke[],
  options: { durationMs?: number; pauseMs?: number } = {},
): StrokeTiming[] {
  if (strokes.length === 0) return [];
  const pauseMs = Math.max(0, options.pauseMs ?? DEFAULT_PAUSE_MS);
  const measured = strokes.map((s) => computeArcLengths(s.points));
  const weights = measured.map((m) => Math.max(MIN_EFFECTIVE_ARC_LENGTH, m.total));

  let strokeDurations: number[];
  if (options.durationMs !== undefined) {
    const totalTarget = Math.max(0, options.durationMs);
    const totalPauses = pauseMs * Math.max(0, strokes.length - 1);
    const effectivePause = totalTarget === 0 ? 0 : Math.min(pauseMs, totalPauses > totalTarget * 0.5 ? (totalTarget * 0.5) / Math.max(1, strokes.length - 1) : pauseMs);
    const drawBudget = Math.max(0, totalTarget - effectivePause * Math.max(0, strokes.length - 1));
    const weightSum = weights.reduce((a, b) => a + b, 0);
    strokeDurations = weights.map((w) => (weightSum > 0 ? (drawBudget * w) / weightSum : 0));

    let cursor = 0;
    return strokes.map((_, i) => {
      const startMs = cursor;
      const endMs = startMs + strokeDurations[i];
      cursor = endMs + (i + 1 < strokes.length ? effectivePause : 0);
      return {
        startMs,
        endMs,
        arcLength: measured[i].total,
        cumulativeLengths: measured[i].cumulative,
      };
    });
  }

  strokeDurations = weights.map((w) => {
    const raw = (w / AUTO_PEN_SPEED_PX_PER_SEC) * 1000;
    return Math.max(MIN_STROKE_MS, Math.min(MAX_STROKE_MS, raw));
  });

  const drawSum = strokeDurations.reduce((a, b) => a + b, 0);
  if (drawSum > MAX_AUTO_DRAW_MS) {
    const scale = MAX_AUTO_DRAW_MS / drawSum;
    strokeDurations = strokeDurations.map((d) => d * scale);
  }

  const gaps = Math.max(0, strokes.length - 1);
  const autoPause = gaps > 0 ? Math.min(pauseMs, MAX_AUTO_TOTAL_PAUSE_MS / gaps) : 0;

  let cursor = 0;
  return strokes.map((_, i) => {
    const startMs = cursor;
    const endMs = startMs + strokeDurations[i];
    cursor = endMs + (i + 1 < strokes.length ? autoPause : 0);
    return {
      startMs,
      endMs,
      arcLength: measured[i].total,
      cumulativeLengths: measured[i].cumulative,
    };
  });
}

interface ActiveStrokeMeta {
  id: string;
  seed: number;
  version: number;
  created: number;
}

export class LiveStrokePlayer {
  private adapter: StrokePlayerAdapter;
  private rafId: number | null = null;
  private active = false;
  private job: DrawStrokesJob | null = null;
  private timings: StrokeTiming[] = [];
  private strokeMeta: ActiveStrokeMeta[] = [];
  private committedElements: ExcalidrawElement[] = [];
  private completedCount = 0;
  private hasPartialPreview = false;
  private startTs = 0;

  constructor(adapter: StrokePlayerAdapter) {
    this.adapter = adapter;
  }

  isActive(): boolean {
    return this.active;
  }

  start(job: DrawStrokesJob): void {
    if (this.active) {
      this.cancel();
    }
    if (!job.strokes || job.strokes.length === 0) return;

    if (job.mode === "replace") {
      this.adapter.updateElements([], "IMMEDIATELY");
    }

    this.committedElements = [...this.adapter.getElements()];
    this.job = job;
    this.timings = scheduleStrokes(job.strokes, {
      durationMs: job.durationMs,
      pauseMs: job.pauseMs,
    });
    const createdNow = Date.now();
    this.strokeMeta = job.strokes.map(() => ({
      id: generateElementId(),
      seed: randomInt(),
      version: 1,
      created: createdNow,
    }));
    this.completedCount = 0;
    this.hasPartialPreview = false;
    this.active = true;
    this.startTs = this.now();

    if (job.fitToContent !== false && this.adapter.fitBounds) {
      this.adapter.fitBounds(computeJobBounds(job.strokes));
    }

    this.emitProgress(0);

    if (job.durationMs === 0) {
      this.step(this.startTs);
      return;
    }

    this.scheduleNextFrame();
  }

  cancel(): void {
    if (!this.active || !this.job) return;
    if (this.rafId !== null) {
      this.cancelFrame(this.rafId);
      this.rafId = null;
    }
    if (this.hasPartialPreview) {
      // Discard the unfinished partial stroke while preserving all completed strokes
      this.adapter.updateElements(this.committedElements, "NEVER");
      this.hasPartialPreview = false;
    }
    const result = {
      requestId: this.job.requestId,
      completedStrokes: this.completedCount,
      totalStrokes: this.job.strokes.length,
    };
    this.active = false;
    this.job = null;
    this.timings = [];
    this.strokeMeta = [];
    this.adapter.onProgress?.({
      active: false,
      requestId: result.requestId,
      completedStrokes: result.completedStrokes,
      totalStrokes: result.totalStrokes,
      currentStrokeIndex: -1,
    });
    this.adapter.onCancelled?.(result);
  }

  private now(): number {
    return this.adapter.now ? this.adapter.now() : performance.now();
  }

  private requestFrame(cb: (ts: number) => void): number {
    return this.adapter.requestFrame ? this.adapter.requestFrame(cb) : window.requestAnimationFrame(cb);
  }

  private cancelFrame(id: number): void {
    if (this.adapter.cancelFrame) {
      this.adapter.cancelFrame(id);
    } else {
      window.cancelAnimationFrame(id);
    }
  }

  private scheduleNextFrame(): void {
    this.rafId = this.requestFrame((ts) => {
      this.rafId = null;
      this.step(ts);
    });
  }

  private emitProgress(currentStrokeIndex: number): void {
    if (!this.job) return;
    this.adapter.onProgress?.({
      active: this.active,
      requestId: this.job.requestId,
      completedStrokes: this.completedCount,
      totalStrokes: this.job.strokes.length,
      currentStrokeIndex,
    });
  }

  private commitCompletedStroke(index: number): void {
    if (!this.job) return;
    const stroke = this.job.strokes[index];
    const meta = this.strokeMeta[index];
    meta.version += 1;

    const full = sliceStrokeByProgress(stroke.points, stroke.pressures, 1, {
      cumulative: this.timings[index].cumulativeLengths,
      total: this.timings[index].arcLength,
    });
    const finalEl = buildFreeDrawElement(stroke, full.points, full.pressures, {
      id: meta.id,
      seed: meta.seed,
      version: meta.version,
      created: meta.created,
      updated: Date.now(),
      defaultStrokeColor: this.adapter.defaultStrokeColor(),
    });

    // Reset Excalidraw's history snapshot back to committedElements before committing
    // so this stroke is captured as a single clean undo/redo step.
    if (this.hasPartialPreview) {
      this.adapter.updateElements(this.committedElements, "NEVER");
      this.hasPartialPreview = false;
    }

    this.committedElements = [...this.committedElements, finalEl];
    this.adapter.updateElements(this.committedElements, "IMMEDIATELY");
    this.completedCount = index + 1;
  }

  private step(ts: number): void {
    if (!this.active || !this.job) return;
    const elapsed = Math.max(0, ts - this.startTs);
    const totalStrokes = this.job.strokes.length;

    while (this.completedCount < totalStrokes && elapsed >= this.timings[this.completedCount].endMs) {
      this.commitCompletedStroke(this.completedCount);
    }

    if (this.completedCount >= totalStrokes) {
      const result = {
        requestId: this.job.requestId,
        completedStrokes: this.completedCount,
        totalStrokes,
      };
      this.active = false;
      this.job = null;
      this.timings = [];
      this.strokeMeta = [];
      this.adapter.onProgress?.({
        active: false,
        requestId: result.requestId,
        completedStrokes: result.completedStrokes,
        totalStrokes: result.totalStrokes,
        currentStrokeIndex: -1,
      });
      this.adapter.onFinished?.(result);
      return;
    }

    const idx = this.completedCount;
    const timing = this.timings[idx];
    if (elapsed >= timing.startMs) {
      const duration = Math.max(1, timing.endMs - timing.startMs);
      const progress = Math.max(0.01, Math.min(0.999, (elapsed - timing.startMs) / duration));
      const stroke = this.job.strokes[idx];
      const meta = this.strokeMeta[idx];
      meta.version += 1;

      const partial = sliceStrokeByProgress(stroke.points, stroke.pressures, progress, {
        cumulative: timing.cumulativeLengths,
        total: timing.arcLength,
      });
      const partialEl = buildFreeDrawElement(stroke, partial.points, partial.pressures, {
        id: meta.id,
        seed: meta.seed,
        version: meta.version,
        created: meta.created,
        updated: Date.now(),
        defaultStrokeColor: this.adapter.defaultStrokeColor(),
      });

      this.adapter.updateElements([...this.committedElements, partialEl], "NEVER");
      this.hasPartialPreview = true;
    }

    this.emitProgress(idx);
    this.scheduleNextFrame();
  }
}
