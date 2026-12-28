import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { compileSketch } from "../cli/sketch-compiler.mjs";
import { bounds, segmentDistance, LIMITS } from "../cli/stroke-common.mjs";
import { ROOT, mockHost, runCli } from "./helpers-live.mjs";

const fixture = (name) => fs.readFileSync(path.join(ROOT, "tests", "fixtures", name), "utf8");
let host;
before(async () => { host = await mockHost(); });
after(async () => { await host.close(); });
const near = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, a + " != " + b);

describe("compact sketch compiler", () => {
  it("compiles every command and shape in input order with finite coordinates", () => {
    const { strokes } = compileSketch(fixture("all-commands.sketch"));
    assert.ok(strokes.length > 10);
    for (const s of strokes) {
      assert.ok(s.points.length >= 2);
      for (const p of s.points) {
        assert.equal(p.length, 2);
        assert.ok(p.every(Number.isFinite));
      }
    }
    assert.deepEqual(strokes[0].points[0], [10, 10]);
    assert.deepEqual(strokes[1].points[0], [110, 110]);
    const ellipse = bounds([strokes[2]]);
    near((ellipse.minX + ellipse.maxX) / 2, 200);
    near((ellipse.minY + ellipse.maxY) / 2, 100);
    assert.deepEqual(bounds([strokes[3]]), { minX: 260, minY: 40, maxX: 360, maxY: 100, width: 100, height: 60 });
    assert.deepEqual(strokes[4].points, [[380, 40], [420, 40], [420, 70], [380, 70], [380, 40]]);
    assert.deepEqual(strokes[5].points, [[40, 180], [160, 180]]);
    assert.deepEqual(strokes[6].points[1], [160, 180]);
    assert.equal(bounds([strokes[7]]).minX, 200);
    for (const i of [0, 1, 2, 3, 4]) assert.deepEqual(strokes[i].points[0], strokes[i].points.at(-1));
  });

  it("preserves colors, widths and other per-stroke styles", () => {
    const { strokes } = compileSketch(fixture("all-commands.sketch"));
    assert.equal(strokes[0].strokeColor, "#334455");
    assert.equal(strokes[0].strokeWidth, 2);
    assert.equal(strokes[0].opacity, 90);
    assert.equal(strokes[2].strokeColor, "#e06c75");
    assert.equal(strokes[2].strokeWidth, 4);
    assert.equal(strokes[3].strokeColor, "#50a0d0");
    assert.equal(strokes[3].strokeWidth, 1.5);
    assert.equal(strokes[4].strokeColor, "#334455");
    assert.equal(strokes[7].strokeColor, "#8a5cc2");
    const custom = compileSketch("{color=transparent width=0.25 opacity=0 roughness=3 pressure=on} M 0 0 L 1 1\nE 0 0 2 2").strokes;
    assert.deepEqual(custom[0], {
      points: [[0, 0], [1, 1]], strokeColor: "transparent", strokeWidth: 0.25,
      opacity: 0, roughness: 3, simulatePressure: true,
    });
    assert.equal(custom[1].strokeColor, undefined);
    for (const c of ["#abc", "#abcd", "#A1B2C3", "#A1B2C3D4"]) {
      assert.equal(compileSketch("color " + c + " E 0 0 1 1").strokes[0].strokeColor, c);
    }
  });

  it("remembers layer styles without reordering strokes", () => {
    const { strokes } = compileSketch([
      "layer ink", "color #111", "M 0 0 L 1 0",
      "layer accent", "color #f00", "width 5", "M 2 0 L 3 0",
      "layer ink", "M 4 0 L 5 0",
      "layer accent", "M 6 0 L 7 0",
    ].join("\n"));
    assert.deepEqual(strokes.map((s) => s.strokeColor), ["#111", "#f00", "#111", "#f00"]);
    assert.deepEqual(strokes.map((s) => s.points[0][0]), [0, 2, 4, 6]);
    assert.equal(strokes[3].strokeWidth, 5);
  });

  it("samples curves adaptively within the requested tolerance", () => {
    const tolerance = 0.2;
    const { strokes } = compileSketch("M 0 0 C 0 200 300 -100 300 100 M 0 300 Q 150 500 300 300", { tolerance });
    for (let i = 0; i <= 100; i++) {
      const t = i / 100, u = 1 - t;
      const cubic = [3 * u * t * t * 300 + t ** 3 * 300, 3 * u * u * t * 200 - 3 * u * t * t * 100 + t ** 3 * 100];
      const quad = [2 * u * t * 150 + t * t * 300, u * u * 300 + 2 * u * t * 500 + t * t * 300];
      for (const [p, s] of [[cubic, strokes[0]], [quad, strokes[1]]]) {
        let best = Infinity;
        for (let j = 1; j < s.points.length; j++) best = Math.min(best, segmentDistance(p, s.points[j - 1], s.points[j]));
        assert.ok(best <= tolerance + 0.002, "curve deviation " + best);
      }
    }
    assert.equal(compileSketch("M 0 0 C 10 0 20 0 30 0").strokes[0].points.length, 2);
  });

  it("applies scaling, rotation, translation and fitting", () => {
    const src = "M 0 0 L 100 0 L 100 50";
    const { strokes } = compileSketch(src, {
      transforms: [
        { type: "scale", values: [2] },
        { type: "rotate", values: [90] },
        { type: "translate", values: [10, 20] },
      ],
    });
    assert.deepEqual(strokes[0].points, [[10, 20], [10, 220], [-90, 220]]);
    const fitted = compileSketch("transform fit 10 20 200 200\n" + src).strokes;
    assert.deepEqual(fitted[0].points, [[10, 70], [210, 70], [210, 170]]);
    const mirrored = compileSketch(src, { transforms: [{ type: "scale", values: [-1, 1] }] });
    assert.deepEqual(mirrored.strokes[0].points[1], [-100, 0]);
    const enlarged = compileSketch("E 0 0 2 2", { transforms: [{ type: "scale", values: [100] }] });
    assert.ok(enlarged.strokes[0].points.length > compileSketch("E 0 0 2 2").strokes[0].points.length);
  });

  it("draws single-line text as pen strokes", () => {
    const { strokes } = compileSketch('T 10 20 12 "AB 1"');
    assert.equal(strokes.length, 2 + 3 + 2);
    const b = bounds(strokes);
    assert.equal(b.minX, 10);
    assert.equal(b.minY, 20);
    assert.equal(b.maxY, 32);
    assert.throws(() => compileSketch('T 0 0 12 "🙂"'), /unsupported text character/);
  });

  it("compiles the pony demo within all limits", () => {
    const payload = compileSketch(fixture("pony.sketch"));
    assert.ok(payload.strokes.length >= 50);
    assert.ok(payload.strokes.length <= LIMITS.strokes);
    assert.ok(new Set(payload.strokes.map((s) => s.strokeColor)).size >= 5);
  });

  const invalid = [
    ["M 0 0 L 10", /malformed L/],
    ["M 0 0 X 10 10", /unknown command: X/],
    ["L 10 10", /requires a preceding M/],
    ["Z", /malformed Z/],
    ["M 0 0", /draws nothing/],
    ["M 0 0 L NaN 10", /non-finite/],
    ["M 0 0 L Infinity 10", /non-finite/],
    ["M 0 0 L 1e999 10", /non-finite/],
    ["M 0 0 L 1000001 10", /out of bounds/],
    ["color red M 0 0 L 1 1", /invalid color/],
    ["color #12345 M 0 0 L 1 1", /invalid color/],
    ["width 0 M 0 0 L 1 1", /invalid width/],
    ["width 65 M 0 0 L 1 1", /invalid width/],
    ["opacity 101 M 0 0 L 1 1", /invalid opacity/],
    ["roughness -1 M 0 0 L 1 1", /invalid roughness/],
    ["E 0 0 -1 2", /invalid ellipse/],
    ["R 0 0 10 10 6", /invalid rectangle/],
    ["A 1 1 1 1", /invalid arrow/],
    ['T 0 0 10 "unterminated', /unterminated/],
    ["M 0,,0 L 1 1", /comma/],
    ["M 0 0 L 1 2 3", /unexpected extra number/],
    ["{color=#fff}", /style block/],
    ["{fill=#fff} E 0 0 1 1", /unknown style/],
    ["transform scale 0 E 0 0 1 1", /invalid scale/],
    ["transform fit 0 0 0 10 E 0 0 1 1", /invalid fit/],
    ["", /no drawable strokes/],
  ];
  for (const [src, pattern] of invalid) {
    it("rejects invalid sketch " + JSON.stringify(src), () => {
      assert.throws(() => compileSketch(src), pattern);
    });
  }

  it("reports the line number of an error", () => {
    assert.throws(() => compileSketch("M 0 0 L 1 1\n// comment\nW 2 3"), /line 3: unknown command/);
  });

  it("enforces stroke, point and input limits", () => {
    assert.throws(() => compileSketch("M 0 0 L 1 1\n".repeat(501)), /stroke count exceeds/);
    assert.throws(() => compileSketch("M 0 0 " + Array.from({ length: 4096 }, (_, i) => "L " + (i + 1) + " " + (i % 2)).join(" ")), /points per stroke/);
    assert.throws(() => compileSketch("E 0 0 100000 100000\n".repeat(500)), /limit/);
    assert.throws(() => compileSketch(" ".repeat(LIMITS.payloadBytes + 1)), /1 MiB/);
    assert.throws(() => compileSketch("M 0 0 L 900000 0", { transforms: [{ type: "scale", values: [2] }] }), /out of bounds/);
  });

  it("treats sketch input only as data", () => {
    for (const src of [
      "process.exit(0)",
      'require("fs").writeFileSync("executed", "x")',
      "M 0 0 L 1+1 2",
      'import fs from "node:fs"',
    ]) assert.throws(() => compileSketch(src));
    const layered = compileSketch("layer __proto__\ncolor #123\nM 0 0 L 1 1");
    assert.equal(layered.strokes[0].strokeColor, "#123");
    assert.equal({}.color, undefined);
  });
});

describe("bin/excalidraw draw-sketch", () => {
  it("compiles to a file or stdout without contacting the canvas", async () => {
    host.received.length = 0;
    const out = path.join(host.dir, "pony.json");
    const file = path.join(ROOT, "tests", "fixtures", "pony.sketch");
    const a = await runCli(["draw-sketch", file, "--output", out, "--socket", host.socket]);
    assert.equal(a.code, 0, a.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(out, "utf8")), compileSketch(fixture("pony.sketch")));
    const b = await runCli(["draw-sketch", "-", "--output", "-"], { input: "M 1 2 L 3 4" });
    assert.equal(b.code, 0, b.stderr);
    assert.deepEqual(JSON.parse(b.stdout).strokes[0].points, [[1, 2], [3, 4]]);
    assert.equal(host.received.length, 0);
  });

  it("streams compiled strokes to the live canvas", async () => {
    host.received.length = 0;
    const file = path.join(ROOT, "tests", "fixtures", "all-commands.sketch");
    const res = await runCli(["draw-sketch", file, "--socket", host.socket, "--duration", "1000", "--mode", "replace"]);
    assert.equal(res.code, 0, res.stderr);
    assert.equal(JSON.parse(res.stdout).ok, true);
    assert.equal(host.received.length, 1);
    assert.equal(host.received[0].cmd, "draw-strokes");
    assert.equal(host.received[0].mode, "replace");
    assert.equal(host.received[0].durationMs, 1000);
    assert.deepEqual(host.received[0].strokes, compileSketch(fixture("all-commands.sketch")).strokes);
  });

  it("draws nothing when any part of the sketch is invalid", async () => {
    host.received.length = 0;
    const out = path.join(host.dir, "invalid.json");
    const res = await runCli(
      ["draw-sketch", "-", "--socket", host.socket, "--output", out, "--live"],
      { input: "M 0 0 L 10 10\ncolor nope\nE 0 0 5 5" },
    );
    assert.notEqual(res.code, 0);
    assert.match(res.stderr, /line 2: invalid color/);
    assert.equal(host.received.length, 0);
    assert.equal(fs.existsSync(out), false);
    const badOption = await runCli(["draw-sketch", "-", "--socket", host.socket, "--fit", "0,0,NaN,2"], { input: "E 0 0 2 2" });
    assert.notEqual(badOption.code, 0);
    assert.equal(host.received.length, 0);
  });
});
