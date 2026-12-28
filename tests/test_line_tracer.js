import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { traceImageFile, traceRaster } from "../cli/line-tracer.mjs";
import { decodePng } from "../cli/image-decode.mjs";
import { bounds, dist, validateStrokes, LIMITS } from "../cli/stroke-common.mjs";
import { ROOT, mockHost, runCli } from "./helpers-live.mjs";

const fixture = (name) => path.join(ROOT, "tests", "fixtures", name);
const has = (cmd) => spawnSync("sh", ["-c", "command -v " + cmd], { stdio: "ignore" }).status === 0;
const external = has("magick") || has("convert") || has("ffmpeg");
const svg = has("rsvg-convert") || has("magick") || has("convert");

let host;
before(async () => { host = await mockHost(); });
after(async () => { await host.close(); });

function raster(w, h, draw) {
  const data = new Uint8Array(w * h * 4).fill(255);
  const set = (x, y, c = [0, 0, 0]) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = (y * w + x) * 4;
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
  };
  draw(set);
  return { width: w, height: h, data };
}

function checkBasic(strokes) {
  assert.equal(strokes.length, 2, "a thick circle and a thick line each become one centerline");
  const circle = strokes.find((s) => dist(s.points[0], s.points.at(-1)) < 3);
  const line = strokes.find((s) => s !== circle);
  assert.ok(circle, "circle is closed");
  assert.ok(line);
  for (const p of circle.points) {
    const r = dist(p, [90, 90]);
    assert.ok(Math.abs(r - 60) < 5, "circle radius " + r);
  }
  const ends = [line.points[0], line.points.at(-1)].sort((a, b) => a[0] - b[0]);
  assert.ok(dist(ends[0], [190, 40]) < 6, JSON.stringify(ends));
  assert.ok(dist(ends[1], [290, 160]) < 6, JSON.stringify(ends));
  assert.ok(line.points.length <= 4, "straight line is simplified");
}

describe("line-art tracer", () => {
  it("traces a PNG circle and separate line as single centerlines", () => {
    checkBasic(traceImageFile(fixture("trace-basic.png")).payload.strokes);
    checkBasic(traceImageFile(fixture("trace-palette.png")).payload.strokes);
  });

  it("traces JPEG and WebP images", { skip: !external && "ImageMagick or FFmpeg is not installed" }, () => {
    checkBasic(traceImageFile(fixture("trace-basic.jpg")).payload.strokes);
    checkBasic(traceImageFile(fixture("trace-basic.webp")).payload.strokes);
  });

  it("traces SVG images", { skip: !svg && "SVG renderer is not installed" }, () => {
    const { strokes } = traceImageFile(fixture("trace-basic.svg"), {
      transforms: [{ type: "fit", values: [0, 0, 320, 200] }],
    }).payload;
    assert.equal(strokes.length, 2);
    validateStrokes(strokes);
  });

  it("handles transparency, inverted images and colors", () => {
    const transparent = traceImageFile(fixture("trace-transparent.png"), { colors: true }).payload.strokes;
    assert.equal(transparent.length, 1);
    assert.equal(transparent[0].strokeColor, "#dc1e28");

    const inverted = raster(100, 60, (set) => {
      for (let y = 0; y < 60; y++) for (let x = 0; x < 100; x++) set(x, y, [0, 0, 0]);
      for (let y = 28; y <= 31; y++) for (let x = 10; x <= 90; x++) set(x, y, [255, 255, 255]);
    });
    const traced = traceRaster(inverted, { invert: true }).payload.strokes;
    assert.equal(traced.length, 1);
    for (const p of traced[0].points) assert.ok(Math.abs(p[1] - 29.5) <= 1.5);
  });

  it("removes small noise", () => {
    const image = raster(100, 100, (set) => {
      for (let x = 10; x < 90; x++) set(x, 50);
      set(5, 5); set(6, 5);
      set(80, 80);
    });
    assert.equal(traceRaster(image).payload.strokes.length, 1);
  });

  it("joins crossing lines into continuous strokes", () => {
    const image = raster(160, 160, (set) => {
      for (let i = 10; i <= 150; i++) {
        for (let d = -1; d <= 1; d++) {
          set(i, 80 + d);
          set(80 + d, i);
        }
      }
    });
    const { strokes } = traceRaster(image).payload;
    assert.ok(strokes.length <= 3, "stroke count " + strokes.length);
    assert.ok(strokes.length >= 1);
  });

  it("fits within the requested position and size while preserving aspect ratio", () => {
    const fit = [-120.5, 75.25, 300, 180];
    const { strokes } = traceImageFile(fixture("fairy-unicorn.jpg"), {
      transforms: [{ type: "fit", values: fit }],
    }).payload;
    const b = bounds(strokes);
    assert.ok(b.minX >= fit[0] && b.minY >= fit[1]);
    assert.ok(b.maxX <= fit[0] + fit[2] && b.maxY <= fit[1] + fit[3]);
    const original = bounds(traceImageFile(fixture("fairy-unicorn.jpg")).payload.strokes);
    assert.ok(Math.abs(b.width / b.height - original.width / original.height) < 0.01);
    assert.ok(Math.abs(b.width - fit[2]) < 0.01 || Math.abs(b.height - fit[3]) < 0.01);
  });

  it("traces a detailed illustration within host limits", () => {
    const { payload } = traceImageFile(fixture("fairy-unicorn.jpg"), {
      style: { color: "#334455", width: 1.5, opacity: 80, roughness: 0 },
    });
    validateStrokes(payload.strokes);
    assert.ok(payload.strokes.length > 20);
    for (const s of payload.strokes) {
      assert.equal(s.strokeColor, "#334455");
      assert.equal(s.strokeWidth, 1.5);
      assert.equal(s.opacity, 80);
    }
  });

  it("orders long structural strokes before details", () => {
    const image = raster(300, 200, (set) => {
      for (let x = 10; x < 25; x++) set(x, 10);
      for (let x = 20; x < 280; x++) set(x, 100);
      for (let y = 140; y < 180; y++) set(150, y);
    });
    const artist = traceRaster(image, { order: "artist" }).payload.strokes;
    assert.equal(artist.length, 3);
    assert.ok(dist(artist[0].points[0], artist[0].points.at(-1)) > 200);
    const travel = traceRaster(image, { order: "travel" }).payload.strokes;
    assert.ok(travel[0].points[0][1] < 20);
    assert.deepEqual(
      traceRaster(image, { order: "none" }).payload.strokes.length,
      3,
    );
  });

  it("automatically enforces stroke and point budgets", () => {
    const image = raster(600, 600, (set) => {
      for (let row = 0; row < 30; row++) {
        for (let col = 0; col < 20; col++) {
          for (let x = 0; x < 15; x++) set(col * 30 + 5 + x, row * 20 + 5);
        }
      }
    });
    const many = traceRaster(image);
    assert.equal(many.payload.strokes.length, LIMITS.strokes);
    assert.match(many.warnings.join(" "), /omitted 100/);

    const reduced = traceRaster(image, { maxStrokes: 10, maxPoints: 20 });
    assert.ok(reduced.payload.strokes.length <= 10);
    assert.ok(reduced.payload.strokes.reduce((n, s) => n + s.points.length, 0) <= 20);

    const detailed = traceImageFile(fixture("fairy-unicorn.jpg"), { simplify: 0, maxPoints: 800 });
    assert.ok(detailed.payload.strokes.reduce((n, s) => n + s.points.length, 0) <= 800);
    validateStrokes(detailed.payload.strokes);
  });

  it("returns no strokes for a blank image", () => {
    assert.deepEqual(traceRaster(raster(20, 20, () => {})).payload, { strokes: [] });
  });

  it("rejects corrupt PNG data", () => {
    const data = fs.readFileSync(fixture("trace-basic.png"));
    assert.throws(() => decodePng(data.subarray(0, data.length - 20)), /unreadable PNG/);
    const corrupt = Buffer.from(data);
    corrupt[45] ^= 255;
    assert.throws(() => decodePng(corrupt), /unreadable PNG/);
  });
});

describe("bin/excalidraw trace-image", () => {
  it("compiles to JSON and streams to the live canvas", async () => {
    host.received.length = 0;
    const file = fixture("trace-basic.png");
    const out = path.join(host.dir, "trace.json");
    const a = await runCli(["trace-image", file, "--output", out, "--fit", "10,20,300,200", "--socket", host.socket]);
    assert.equal(a.code, 0, a.stderr);
    assert.equal(host.received.length, 0);
    const saved = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.equal(saved.strokes.length, 2);

    const b = await runCli(["trace-image", file, "--fit", "10,20,300,200", "--socket", host.socket, "--duration", "500"]);
    assert.equal(b.code, 0, b.stderr);
    assert.equal(JSON.parse(b.stdout).ok, true);
    assert.equal(host.received.length, 1);
    assert.equal(host.received[0].cmd, "draw-strokes");
    assert.deepEqual(host.received[0].strokes, saved.strokes);
  });

  it("reports a blank image without changing the canvas", async () => {
    host.received.length = 0;
    // Generate a blank PNG from the existing fixture by making every pixel white.
    const zlib = await import("node:zlib");
    const png = blankPng(zlib);
    const file = path.join(host.dir, "blank.png");
    fs.writeFileSync(file, png);
    const res = await runCli(["trace-image", file, "--socket", host.socket, "--mode", "replace"]);
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stderr, /no lines found.*Nothing was drawn/);
    assert.equal(host.received.length, 0);
    const compiled = await runCli(["trace-image", file, "--output", "-"]);
    assert.equal(compiled.code, 0, compiled.stderr);
    assert.deepEqual(JSON.parse(compiled.stdout), { strokes: [] });
  });

  it("fails clearly on missing, unreadable and unsupported files without drawing", async () => {
    host.received.length = 0;
    const unsupported = path.join(host.dir, "notes.txt");
    fs.writeFileSync(unsupported, "not an image");
    const corrupt = path.join(host.dir, "broken.png");
    fs.writeFileSync(corrupt, fs.readFileSync(fixture("trace-basic.png")).subarray(0, 40));
    const cases = [
      [path.join(host.dir, "missing.png"), /cannot read image/],
      [host.dir, /cannot read image/],
      [unsupported, /unsupported image format/],
      [corrupt, /unreadable PNG/],
    ];
    for (const [file, pattern] of cases) {
      const res = await runCli(["trace-image", file, "--socket", host.socket]);
      assert.notEqual(res.code, 0);
      assert.match(res.stderr, pattern);
    }
    const bad = await runCli(["trace-image", fixture("trace-basic.png"), "--threshold", "300", "--socket", host.socket]);
    assert.notEqual(bad.code, 0);
    assert.match(bad.stderr, /threshold/);
    assert.equal(host.received.length, 0);
  });

  it("explains missing optional decoders and rejects external SVG resources", async () => {
    host.received.length = 0;
    const emptyBin = path.join(host.dir, "empty-bin");
    fs.mkdirSync(emptyBin);
    fs.symlinkSync("/bin/bash", path.join(emptyBin, "bash"));
    fs.symlinkSync("/usr/bin/dirname", path.join(emptyBin, "dirname"));
    const res = await runCli(["trace-image", fixture("trace-basic.jpg"), "--socket", host.socket], {
      env: { PATH: emptyBin, NODE_BIN: process.execPath },
    });
    assert.notEqual(res.code, 0);
    assert.match(res.stderr, /install ImageMagick/);

    const file = path.join(host.dir, "external.svg");
    fs.writeFileSync(file, '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.com/a.png"/></svg>');
    const externalRes = await runCli(["trace-image", file, "--socket", host.socket]);
    assert.notEqual(externalRes.code, 0);
    assert.match(externalRes.stderr, /unsupported SVG/);
    assert.equal(host.received.length, 0);
  });
});

function blankPng(zlib) {
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(8, 0);
  ihdr.writeUInt32BE(8, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.alloc(9 * 8, 0).map((_, i) => i % 9 === 0 ? 0 : 255))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
