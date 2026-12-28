import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ROOT, CLI, runCli } from "./helpers-live.mjs";
import { chunkDrawMessage } from "../cli/live-draw.mjs";

const MIB = 1024 * 1024;

// Mock host that records every received line with its byte size.
async function recordingHost() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exoff-sec-"));
  const socket = path.join(dir, "host.sock");
  const lines = [];
  const server = net.createServer((conn) => {
    let buf = Buffer.alloc(0);
    conn.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      let nl;
      while ((nl = buf.indexOf(10)) >= 0) {
        const raw = buf.subarray(0, nl);
        buf = buf.subarray(nl + 1);
        const msg = JSON.parse(raw.toString("utf8"));
        lines.push({ msg, bytes: raw.length + 1 });
        if (msg.cmd === "state") {
          conn.write(JSON.stringify({ event: "ready", pid: 1, kind: "untitled", path: null }) + "\n");
        } else if (msg.cmd === "draw-strokes" || (msg.cmd === "draw-strokes-chunk" && msg.chunkIndex === msg.chunkCount - 1)) {
          conn.write(JSON.stringify({ event: "draw-started", requestId: msg.requestId, strokeCount: 1 }) + "\n");
          conn.write(JSON.stringify({ event: "draw-finished", requestId: msg.requestId, completedStrokes: 1, totalStrokes: 1 }) + "\n");
        } else if (msg.cmd === "canvas-status") {
          conn.write(JSON.stringify({ event: "canvas-status", requestId: msg.requestId, canvasOpen: true, elementCount: 7, drawing: false, path: null }) + "\n");
        } else if (msg.cmd === "snapshot") {
          if (msg.format === "json") {
            conn.write(JSON.stringify({ event: "snapshot", requestId: msg.requestId, format: "json", elementCount: 7, drawing: false, scene: JSON.stringify({ elements: [] }) }) + "\n");
          } else {
            const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(32)]);
            conn.write(JSON.stringify({ event: "snapshot", requestId: msg.requestId, format: "png", elementCount: 7, drawing: false, data: png.toString("base64") }) + "\n");
          }
        }
      }
    });
  });
  await new Promise((resolve) => server.listen(socket, resolve));
  return {
    dir, socket, lines,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function bigStrokes(count, pointsPerStroke) {
  const strokes = [];
  for (let s = 0; s < count; s++) {
    const points = [];
    for (let p = 0; p < pointsPerStroke; p++) {
      points.push([Math.round((p * 1.731 + s) * 1000) / 1000 + 0.123, Math.round((p * 2.317 - s) * 1000) / 1000 + 0.456]);
    }
    strokes.push({ points, strokeWidth: 2 });
  }
  return strokes;
}

describe("CLI help and workflow commands", () => {
  it("lists live drawing commands for both modes, Stop and snapshots in --help", async () => {
    for (const flag of ["--help", "-h", "help"]) {
      const res = await runCli([flag]);
      assert.equal(res.code, 0, res.stderr);
      for (const word of ["draw-sketch", "trace-image", "draw-strokes", "cancel-draw", "snapshot", "canvas-status", "render"]) {
        assert.ok(res.stdout.includes(word), flag + " help lists " + word);
      }
    }
  });

  it("documents exit codes in draw-strokes help", async () => {
    const res = await runCli(["draw-strokes", "--help"]);
    assert.equal(res.code, 0);
    assert.match(res.stdout, /Exit codes/);
  });

  it("reports canvas status and saves snapshots", async () => {
    const host = await recordingHost();
    try {
      const status = await runCli(["canvas-status", "--socket", host.socket]);
      assert.equal(status.code, 0, status.stderr);
      const info = JSON.parse(status.stdout);
      assert.equal(info.canvasOpen, true);
      assert.equal(info.elementCount, 7);

      const png = path.join(host.dir, "snap.png");
      const snap = await runCli(["snapshot", "--socket", host.socket, "--output", png]);
      assert.equal(snap.code, 0, snap.stderr);
      assert.ok(fs.readFileSync(png).subarray(0, 4).equals(Buffer.from([137, 80, 78, 71])));
      assert.equal(JSON.parse(snap.stdout).format, "png");

      const json = path.join(host.dir, "snap.excalidraw");
      const snapJson = await runCli(["snapshot", "--socket", host.socket, "--format", "json", "--output", json]);
      assert.equal(snapJson.code, 0, snapJson.stderr);
      assert.deepEqual(JSON.parse(fs.readFileSync(json, "utf8")), { elements: [] });

      const bad = await runCli(["snapshot", "--socket", host.socket, "--format", "gif", "--output", png]);
      assert.equal(bad.code, 1);
      assert.match(bad.stderr, /--format/);
    } finally {
      await host.close();
    }
  });

  it("refuses to write a snapshot through a symlink", async () => {
    const host = await recordingHost();
    try {
      const victim = path.join(host.dir, "victim.txt");
      fs.writeFileSync(victim, "keep me");
      const link = path.join(host.dir, "snap.png");
      fs.symlinkSync(victim, link);
      const res = await runCli(["snapshot", "--socket", host.socket, "--output", link]);
      assert.equal(res.code, 1);
      assert.match(res.stderr, /symlink/);
      assert.equal(fs.readFileSync(victim, "utf8"), "keep me");
    } finally {
      await host.close();
    }
  });
});

describe("chunked upload of large drawings", () => {
  it("keeps every chunk well below 1 MiB and preserves stroke order", () => {
    const strokes = bigStrokes(200, 400);
    const message = { cmd: "draw-strokes", requestId: "r", strokes };
    assert.ok(Buffer.byteLength(JSON.stringify(message)) > MIB, "fixture exceeds one message");
    const chunks = chunkDrawMessage(message).map((line) => ({ line, obj: JSON.parse(line) }));
    assert.ok(chunks.length > 1);
    const merged = [];
    chunks.forEach(({ line, obj }, i) => {
      assert.ok(Buffer.byteLength(line) < MIB * 0.75, "chunk " + i + " is " + Buffer.byteLength(line) + " bytes");
      assert.equal(obj.cmd, "draw-strokes-chunk");
      assert.equal(obj.chunkIndex, i);
      assert.equal(obj.chunkCount, chunks.length);
      assert.equal(obj.requestId, "r");
      merged.push(...obj.strokes);
    });
    assert.deepEqual(merged, strokes);
  });

  it("uploads a drawing larger than 1 MiB in chunks over the CLI", async () => {
    const host = await recordingHost();
    try {
      const file = path.join(host.dir, "big.json");
      fs.writeFileSync(file, JSON.stringify({ strokes: bigStrokes(200, 400), durationMs: 5000 }));
      assert.ok(fs.statSync(file).size > MIB);
      const res = await runCli(["draw-strokes", file, "--socket", host.socket]);
      assert.equal(res.code, 0, res.stderr);
      const chunks = host.lines.filter((l) => l.msg.cmd === "draw-strokes-chunk");
      assert.ok(chunks.length > 1);
      for (const c of chunks) assert.ok(c.bytes < MIB, "chunk bytes " + c.bytes);
      assert.equal(chunks.reduce((n, c) => n + c.msg.strokes.length, 0), 200);
      assert.equal(chunks[0].msg.durationMs, 5000);
      assert.equal(host.lines.filter((l) => l.msg.cmd === "draw-strokes").length, 0);
    } finally {
      await host.close();
    }
  });

  it("sends small drawings as a single message", async () => {
    const host = await recordingHost();
    try {
      const res = await runCli(["draw-strokes", path.join(ROOT, "tests/fixtures/strokes-demo.json"), "--socket", host.socket]);
      assert.equal(res.code, 0, res.stderr);
      assert.equal(host.lines.filter((l) => l.msg.cmd === "draw-strokes").length, 1);
    } finally {
      await host.close();
    }
  });

  it("rejects inputs above the 8 MiB input limit", async () => {
    const host = await recordingHost();
    try {
      const file = path.join(host.dir, "huge.json");
      fs.writeFileSync(file, " ".repeat(8 * MIB + 10));
      const res = await runCli(["draw-strokes", file, "--socket", host.socket]);
      assert.equal(res.code, 1);
      assert.match(res.stderr, /exceeds .* byte limit/);
      assert.equal(host.lines.filter((l) => l.msg.cmd !== "state").length, 0);
    } finally {
      await host.close();
    }
  });
});

describe("input confinement and unsafe files", () => {
  it("rejects inputs outside EXOFF_INPUT_ROOT, including through symlinks", async () => {
    const host = await recordingHost();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "exoff-elsewhere-"));
    try {
      const root = path.join(host.dir, "root");
      fs.mkdirSync(root);
      const inside = path.join(root, "ok.sketch");
      fs.writeFileSync(inside, "M 0 0 L 10 10\n");
      const secret = path.join(outside, "secret.sketch");
      fs.writeFileSync(secret, "M 0 0 L 5 5\n");
      const link = path.join(root, "link.sketch");
      fs.symlinkSync(secret, link);
      const traversal = path.join(root, path.relative(root, secret));
      const env = { EXOFF_INPUT_ROOT: root };

      const ok = await runCli(["draw-sketch", inside, "--output", "-"], { env });
      assert.equal(ok.code, 0, ok.stderr);

      for (const file of [secret, link, traversal]) {
        const res = await runCli(["draw-sketch", file, "--output", "-"], { env });
        assert.equal(res.code, 1, file);
        assert.match(res.stderr, /outside the allowed input root/);
      }

      const img = path.join(outside, "img.png");
      fs.copyFileSync(path.join(ROOT, "tests/fixtures/trace-basic.png"), img);
      const imgLink = path.join(root, "img.png");
      fs.symlinkSync(img, imgLink);
      for (const file of [img, imgLink]) {
        const res = await runCli(["trace-image", file, "--output", "-"], { env });
        assert.equal(res.code, 1, file);
        assert.match(res.stderr, /outside the allowed input root/);
      }
      const insideImg = path.join(root, "inside.png");
      fs.copyFileSync(path.join(ROOT, "tests/fixtures/trace-basic.png"), insideImg);
      const okImg = await runCli(["trace-image", insideImg, "--output", "-"], { env });
      assert.equal(okImg.code, 0, okImg.stderr);

      const strokes = path.join(outside, "s.json");
      fs.copyFileSync(path.join(ROOT, "tests/fixtures/strokes-demo.json"), strokes);
      const res = await runCli(["draw-strokes", strokes, "--socket", host.socket], { env });
      assert.equal(res.code, 1);
      assert.match(res.stderr, /outside the allowed input root/);
      assert.equal(host.lines.filter((l) => l.msg.cmd !== "state").length, 0);
    } finally {
      await host.close();
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it("rejects oversized images before decoding", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exoff-img-"));
    try {
      const big = path.join(dir, "big.png");
      const fd = fs.openSync(big, "w");
      fs.writeSync(fd, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      fs.ftruncateSync(fd, 20 * MIB + 1);
      fs.closeSync(fd);
      const res = await runCli(["trace-image", big, "--output", "-"]);
      assert.equal(res.code, 1);
      assert.match(res.stderr, /exceeds .* byte limit/);

      // PNG declaring huge dimensions: rejected from the header before inflating pixels.
      const src = fs.readFileSync(path.join(ROOT, "tests/fixtures/trace-basic.png"));
      const bomb = Buffer.from(src);
      bomb.writeUInt32BE(100000, 16);
      bomb.writeUInt32BE(100000, 20);
      const bombPath = path.join(dir, "bomb.png");
      fs.writeFileSync(bombPath, bomb);
      const bombRes = await runCli(["trace-image", bombPath, "--output", "-"]);
      assert.equal(bombRes.code, 1);
      assert.match(bombRes.stderr, /unreadable PNG|dimensions exceed/);

      const fifo = path.join(dir, "pipe.png");
      spawnSync("mkfifo", [fifo]);
      const fifoRes = await runCli(["trace-image", fifo, "--output", "-"]);
      assert.equal(fifoRes.code, 1);
      assert.match(fifoRes.stderr, /not a regular file/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects SVG stylesheets, includes, entities and external references", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exoff-svg-"));
    try {
      const cases = [
        '<?xml version="1.0"?><?xml-stylesheet href="https://example.com/a.css"?><svg xmlns="http://www.w3.org/2000/svg"/>',
        '<svg xmlns="http://www.w3.org/2000/svg"><xi:include href="file:///etc/passwd"/></svg>',
        '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg"/>',
        '<svg xmlns="http://www.w3.org/2000/svg"><use href="https://example.com/a.svg#x"/></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)<\/script></svg>',
      ];
      for (const [i, text] of cases.entries()) {
        const file = path.join(dir, "case" + i + ".svg");
        fs.writeFileSync(file, text);
        const res = await runCli(["trace-image", file, "--output", "-"]);
        assert.equal(res.code, 1, text);
        assert.match(res.stderr, /unsupported SVG/);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("treats filenames that look like options or shell syntax as plain paths", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exoff-name-"));
    try {
      const marker = path.join(dir, "pwned");
      const evil = "-o;touch pwned;$(touch pwned)&";
      fs.copyFileSync(path.join(ROOT, "tests/fixtures/trace-basic.png"), path.join(dir, evil));
      const res = await new Promise((resolve) => {
        const child = spawnSync(CLI, ["trace-image", "--output", "-", "--", evil], { cwd: dir, encoding: "utf8" });
        resolve(child);
      });
      assert.equal(res.status, 0, res.stderr);
      assert.ok(JSON.parse(res.stdout).strokes.length > 0);
      const dash = await runCli(["draw-sketch", "--output", "-", "--", path.join(ROOT, "tests/fixtures/pony.sketch")]);
      assert.equal(dash.code, 0, dash.stderr);
      assert.equal(fs.existsSync(path.join(dir, "pwned")), false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses to write --output through a symlink", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exoff-out-"));
    try {
      const victim = path.join(dir, "victim.txt");
      fs.writeFileSync(victim, "keep");
      const link = path.join(dir, "out.json");
      fs.symlinkSync(victim, link);
      const res = await runCli(["draw-sketch", path.join(ROOT, "tests/fixtures/pony.sketch"), "--output", link]);
      assert.equal(res.code, 1);
      assert.match(res.stderr, /symlink/);
      assert.equal(fs.readFileSync(victim, "utf8"), "keep");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects invalid modes and out-of-range playback options before contacting the canvas", async () => {
    const host = await recordingHost();
    try {
      const fixture = path.join(ROOT, "tests/fixtures/strokes-demo.json");
      for (const args of [["--mode", "overwrite"], ["--duration", "120001"], ["--pause", "5001"], ["--duration", "abc"]]) {
        const res = await runCli(["draw-strokes", fixture, "--socket", host.socket, ...args]);
        assert.equal(res.code, 1, args.join(" "));
      }
      assert.equal(host.lines.filter((l) => l.msg.cmd !== "state").length, 0);
    } finally {
      await host.close();
    }
  });
});
