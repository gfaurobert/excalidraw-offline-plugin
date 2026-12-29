import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const CLI = path.join(ROOT, "bin", "excalidraw");
const FIXTURE = path.join(ROOT, "tests", "fixtures", "strokes-demo.json");

function runCli(args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(CLI, args, {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

function startMockHost(sockPath, handler) {
  return new Promise((resolve, reject) => {
    const server = net.createServer((conn) => {
      let buf = "";
      conn.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        while (true) {
          const nl = buf.indexOf("\n");
          if (nl < 0) break;
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          const msg = JSON.parse(line);
          handler(msg, conn);
        }
      });
    });
    server.on("error", reject);
    server.listen(sockPath, () => resolve(server));
  });
}

describe("bin/excalidraw draw-strokes & cancel-draw", () => {
  it("exits non-zero with a clear error when no canvas is open", async () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "exoff-empty-"));
    try {
      const res = await runCli(["draw-strokes", FIXTURE], { EXOFF_RUNTIME_DIR: emptyDir });
      assert.notEqual(res.code, 0);
      assert.match(res.stderr, /no open Excalidraw canvas/i);
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }
  });

  it("exits non-zero when the only running window is on the Start screen", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exoff-start-"));
    const sockPath = path.join(dir, "host-100.sock");
    const server = await startMockHost(sockPath, (msg, conn) => {
      if (msg.cmd === "state") {
        conn.write(JSON.stringify({ event: "ready", pid: 100, kind: "start", path: null }) + "\n");
      }
    });
    try {
      const res = await runCli(["draw-strokes", FIXTURE], { EXOFF_RUNTIME_DIR: dir });
      assert.notEqual(res.code, 0);
      assert.match(res.stderr, /Start screen|no open Excalidraw canvas/i);
    } finally {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("discovers an open canvas socket, sends strokes, and returns draw-finished", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exoff-canvas-"));
    const sockPath = path.join(dir, "host-200.sock");
    let receivedCmd = null;
    const server = await startMockHost(sockPath, (msg, conn) => {
      if (msg.cmd === "state") {
        conn.write(JSON.stringify({ event: "ready", pid: 200, kind: "untitled", path: null }) + "\n");
      } else if (msg.cmd === "draw-strokes") {
        receivedCmd = msg;
        conn.write(
          JSON.stringify({ event: "draw-started", requestId: msg.requestId, strokeCount: msg.strokes.length }) + "\n"
        );
        conn.write(
          JSON.stringify({
            event: "draw-finished",
            requestId: msg.requestId,
            completedStrokes: msg.strokes.length,
            totalStrokes: msg.strokes.length,
          }) + "\n"
        );
      }
    });
    try {
      const res = await runCli(["draw-strokes", FIXTURE, "--duration", "1200"], { EXOFF_RUNTIME_DIR: dir });
      assert.equal(res.code, 0, res.stderr);
      assert.ok(receivedCmd);
      assert.equal(receivedCmd.strokes.length, 5);
      assert.equal(receivedCmd.durationMs, 1200);
      const out = JSON.parse(res.stdout.trim());
      assert.equal(out.ok, true);
      assert.equal(out.completedStrokes, 5);
    } finally {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("sends cancel-draw to an active canvas", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exoff-cancel-"));
    const sockPath = path.join(dir, "host-300.sock");
    let sawCancel = false;
    const server = await startMockHost(sockPath, (msg, conn) => {
      if (msg.cmd === "state") {
        conn.write(JSON.stringify({ event: "ready", pid: 300, kind: "untitled", path: null }) + "\n");
      } else if (msg.cmd === "cancel-draw") {
        sawCancel = true;
      }
    });
    try {
      const res = await runCli(["cancel-draw"], { EXOFF_RUNTIME_DIR: dir });
      assert.equal(res.code, 0, res.stderr);
      assert.equal(sawCancel, true);
    } finally {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects payloads exceeding the 1 MiB control socket cap", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exoff-big-"));
    const bigFile = path.join(dir, "big.json");
    fs.writeFileSync(bigFile, "x".repeat(8 * 1024 * 1024 + 64));
    try {
      const res = await runCli(["draw-strokes", bigFile], { EXOFF_RUNTIME_DIR: dir });
      assert.notEqual(res.code, 0);
      assert.match(res.stderr, /exceeds .* byte limit/i);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
