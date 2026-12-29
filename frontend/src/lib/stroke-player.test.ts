import { describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement, ExcalidrawFreeDrawElement } from "@excalidraw/excalidraw/element/types";
import {
  buildFreeDrawElement,
  computeJobBounds,
  LiveStrokePlayer,
  scheduleStrokes,
  sliceStrokeByProgress,
  type CaptureMode,
  type RawStroke,
} from "./stroke-player";

describe("stroke-player geometry & conversion", () => {
  it("builds a normalized Excalidraw freedraw element with relative points and bounds", () => {
    const stroke: RawStroke = {
      points: [
        [120, 80],
        [100, 110],
        [160, 140],
      ],
      pressures: [0.3, 0.7, 0.5],
      strokeColor: "#ff5500",
      strokeWidth: 4,
      opacity: 85,
      roughness: 2,
    };

    const el = buildFreeDrawElement(stroke, stroke.points, stroke.pressures!, {
      id: "stroke-1",
      seed: 123,
      version: 2,
      created: 1000,
      updated: 2000,
      defaultStrokeColor: "#1e1e1e",
    });

    expect(el.type).toBe("freedraw");
    expect(el.x).toBe(100);
    expect(el.y).toBe(80);
    expect(el.width).toBe(60);
    expect(el.height).toBe(60);
    expect(el.points).toEqual([
      [20, 0],
      [0, 30],
      [60, 60],
    ]);
    expect(el.pressures).toEqual([0.3, 0.7, 0.5]);
    expect(el.simulatePressure).toBe(false);
    expect(el.strokeColor).toBe("#ff5500");
    expect(el.strokeWidth).toBe(4);
    expect(el.opacity).toBe(85);
    expect(el.roughness).toBe(2);
    expect(el.strokeOptions).toEqual({ variability: "variable", streamline: 0.5 });
  });

  it("handles single-point dot strokes and default color", () => {
    const stroke: RawStroke = { points: [[50, 60]] };
    const el = buildFreeDrawElement(stroke, stroke.points, [], {
      id: "dot-1",
      seed: 1,
      version: 1,
      created: 1,
      updated: 1,
      defaultStrokeColor: "#e5e7eb",
    });
    expect(el.x).toBe(50);
    expect(el.y).toBe(60);
    expect(el.points.length).toBe(2);
    expect(el.simulatePressure).toBe(true);
    expect(el.strokeColor).toBe("#e5e7eb");
  });

  it("smoothly interpolates tip position and pressure along a 2-point line", () => {
    const sliced = sliceStrokeByProgress(
      [
        [0, 0],
        [100, 0],
      ],
      [0.2, 0.8],
      0.5,
    );
    expect(sliced.points).toEqual([
      [0, 0],
      [50, 0],
    ]);
    expect(sliced.pressures[0]).toBeCloseTo(0.2);
    expect(sliced.pressures[1]).toBeCloseTo(0.5);
  });

  it("computes padded bounding box across all strokes", () => {
    const bounds = computeJobBounds(
      [
        { points: [[10, 20], [50, 40]] },
        { points: [[-20, 100], [80, 10]] },
      ],
      10,
    );
    expect(bounds).toEqual({ x: -30, y: 0, width: 120, height: 110 });
  });
});

describe("scheduleStrokes", () => {
  it("weights playback time by arc length with a pen-lift pause between strokes", () => {
    const shortStroke: RawStroke = { points: [[0, 0], [50, 0]] };
    const longStroke: RawStroke = { points: [[0, 0], [500, 0]] };
    const timings = scheduleStrokes([shortStroke, longStroke], { pauseMs: 100 });

    expect(timings).toHaveLength(2);
    const shortDur = timings[0].endMs - timings[0].startMs;
    const longDur = timings[1].endMs - timings[1].startMs;
    expect(longDur).toBeGreaterThan(shortDur * 4);
    expect(timings[1].startMs - timings[0].endMs).toBeCloseTo(100);
  });

  it("bounds total pen-lift pauses for drawings with hundreds of strokes", () => {
    const strokes: RawStroke[] = Array.from({ length: 470 }, (_, i) => ({
      points: [[i, 0], [i + 10, 5]] as [number, number][],
    }));
    const auto = scheduleStrokes(strokes);
    const autoEnd = auto[auto.length - 1].endMs;
    expect(autoEnd).toBeLessThanOrEqual(15000 + 2000 + 1);
    let autoPauses = 0;
    for (let i = 1; i < auto.length; i += 1) autoPauses += auto[i].startMs - auto[i - 1].endMs;
    expect(autoPauses).toBeLessThanOrEqual(2000 + 1e-6);

    const timed = scheduleStrokes(strokes, { durationMs: 8000 });
    expect(timed[timed.length - 1].endMs).toBeCloseTo(8000, 6);
  });

  it("honors explicit durationMs and pauseMs", () => {
    const strokes: RawStroke[] = [
      { points: [[0, 0], [100, 0]] },
      { points: [[0, 0], [300, 0]] },
    ];
    const timings = scheduleStrokes(strokes, { durationMs: 1000, pauseMs: 100 });
    expect(timings[0].startMs).toBe(0);
    expect(timings[0].endMs).toBeCloseTo(225);
    expect(timings[1].startMs).toBeCloseTo(325);
    expect(timings[1].endMs).toBeCloseTo(1000);
  });
});

describe("LiveStrokePlayer", () => {
  function createHarness() {
    let elements: ExcalidrawElement[] = [];
    const updates: Array<{ count: number; capture: CaptureMode; lastPoints?: number }> = [];
    let currentTime = 0;
    let nextFrameId = 1;
    const frames = new Map<number, (ts: number) => void>();
    const onFinished = vi.fn();
    const onCancelled = vi.fn();
    const fitBounds = vi.fn();

    const player = new LiveStrokePlayer({
      getElements: () => elements,
      updateElements: (next, capture) => {
        elements = [...next];
        const last = next[next.length - 1] as ExcalidrawFreeDrawElement | undefined;
        updates.push({ count: next.length, capture, lastPoints: last?.points?.length });
      },
      fitBounds,
      defaultStrokeColor: () => "#1e1e1e",
      onFinished,
      onCancelled,
      now: () => currentTime,
      requestFrame: (cb) => {
        const id = nextFrameId++;
        frames.set(id, cb);
        return id;
      },
      cancelFrame: (id) => {
        frames.delete(id);
      },
    });

    const tick = (ts: number) => {
      currentTime = ts;
      const pending = [...frames.entries()];
      frames.clear();
      for (const [, cb] of pending) cb(ts);
    };

    return { player, tick, getElements: () => elements, updates, onFinished, onCancelled, fitBounds };
  }

  const threeStrokes: RawStroke[] = [
    { points: [[0, 0], [100, 0], [200, 0]] },
    { points: [[0, 50], [100, 50], [200, 50]] },
    { points: [[0, 100], [100, 100], [200, 100]] },
  ];

  it("animates strokes progressively and commits exactly one IMMEDIATELY undo step per stroke", () => {
    const h = createHarness();
    h.player.start({ requestId: "r1", strokes: threeStrokes, durationMs: 800, pauseMs: 100 });

    expect(h.fitBounds).toHaveBeenCalledTimes(1);
    expect(h.player.isActive()).toBe(true);

    // Mid-stroke 1 (t=100ms): partial preview with NEVER
    h.tick(100);
    expect(h.getElements()).toHaveLength(1);
    expect(h.updates.at(-1)?.capture).toBe("NEVER");

    // End of stroke 1 (t=210ms): reverts preview with NEVER then commits stroke 1 with IMMEDIATELY
    h.tick(210);
    expect(h.getElements()).toHaveLength(1);
    expect(h.updates.at(-1)?.capture).toBe("IMMEDIATELY");

    // Run to completion
    h.tick(450);
    h.tick(650);
    h.tick(900);

    expect(h.player.isActive()).toBe(false);
    expect(h.getElements()).toHaveLength(3);
    expect(h.onFinished).toHaveBeenCalledWith({ requestId: "r1", completedStrokes: 3, totalStrokes: 3 });

    const immediateCommits = h.updates.filter((u) => u.capture === "IMMEDIATELY");
    expect(immediateCommits).toHaveLength(3);
    expect(immediateCommits.map((u) => u.count)).toEqual([1, 2, 3]);
  });

  it("stopping after two completed strokes discards the in-progress 3rd stroke and keeps the first two", () => {
    const h = createHarness();
    h.player.start({ requestId: "r2", strokes: threeStrokes, durationMs: 800, pauseMs: 100 });

    // Stroke 0: 0..200, pause 200..300, Stroke 1: 300..500, pause 500..600, Stroke 2: 600..800
    h.tick(210);
    h.tick(510);
    // Enter stroke 2 partially at t=680
    h.tick(680);
    expect(h.getElements()).toHaveLength(3);

    // Cancel mid-stroke 2
    h.player.cancel();
    expect(h.player.isActive()).toBe(false);
    expect(h.getElements()).toHaveLength(2);
    expect(h.onCancelled).toHaveBeenCalledWith({ requestId: "r2", completedStrokes: 2, totalStrokes: 3 });
    expect(h.onFinished).not.toHaveBeenCalled();

    // Subsequent ticks must not draw stroke 2
    h.tick(1000);
    expect(h.getElements()).toHaveLength(2);
  });

  it("supports mode: replace and cancels an active job when a new one starts", () => {
    const h = createHarness();
    h.player.start({ requestId: "first", strokes: threeStrokes, durationMs: 800, pauseMs: 100 });
    h.tick(250); // stroke 0 done
    expect(h.getElements()).toHaveLength(1);

    h.player.start({
      requestId: "second",
      mode: "replace",
      strokes: [{ points: [[10, 10], [50, 50]] }],
      durationMs: 0,
    });

    expect(h.onCancelled).toHaveBeenCalledWith({ requestId: "first", completedStrokes: 1, totalStrokes: 3 });
    expect(h.onFinished).toHaveBeenCalledWith({ requestId: "second", completedStrokes: 1, totalStrokes: 1 });
    expect(h.getElements()).toHaveLength(1);
    expect((h.getElements()[0] as ExcalidrawFreeDrawElement).x).toBe(10);
  });
});
