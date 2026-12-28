#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { checkInputConfinement } from "./sketch-io.mjs";

const MAX_PAYLOAD_BYTES = 1024 * 1024;
// Drawings whose command line would exceed one socket message are uploaded in chunks.
const CHUNK_TARGET_BYTES = 512 * 1024;
const MAX_DRAW_CHUNKS = 64;
const MAX_ASSEMBLED_BYTES = 8 * 1024 * 1024;
const MAX_INPUT_BYTES = MAX_ASSEMBLED_BYTES;
const PROBE_TIMEOUT_MS = 600;
const QUERY_TIMEOUT_MS = 30000;

function runtimeDir() {
  if (process.env.EXOFF_RUNTIME_DIR) return process.env.EXOFF_RUNTIME_DIR;
  const base = process.env.XDG_RUNTIME_DIR || "/tmp";
  return path.join(base, "gfaurobert.excalidraw-offline");
}

function usage(cmd) {
  if (cmd === "cancel-draw") {
    return [
      "Usage: bin/excalidraw cancel-draw [--socket <path>] [--file <drawing.excalidraw>]",
      "Stop: halts live playback immediately, keeps completed strokes, and discards",
      "a drawing that is still being uploaded in chunks.",
    ].join("\n");
  }
  if (cmd === "canvas-status") {
    return [
      "Usage: bin/excalidraw canvas-status [--socket <path>] [--file <drawing.excalidraw>] [--all]",
      "Prints JSON describing open Excalidraw Offline windows: socket, pid, kind",
      "(file, untitled or start), path, whether a canvas is open, element count and",
      "whether a live drawing is in progress.",
      "  --all   Report every running window instead of the target canvas",
    ].join("\n");
  }
  if (cmd === "snapshot") {
    return [
      "Usage: bin/excalidraw snapshot [--output <path>] [--format png|json] [--socket <path>] [--file <drawing.excalidraw>]",
      "Saves a snapshot of the current canvas: a PNG image (default) or the scene JSON.",
      "Without --output, writes snapshot.png or snapshot.excalidraw in the current directory.",
      "Prints JSON with the written path, element count and drawing state.",
    ].join("\n");
  }
  return [
    "Usage: bin/excalidraw draw-strokes [strokes.json|-] [options]",
    "Options:",
    "  --socket <path>      Connect directly to a host control socket",
    "  --file <path>        Target the window displaying this .excalidraw file",
    "  --mode <mode>        append (default) or replace",
    "  --duration <ms>      Total playback duration in milliseconds (0 to 120000)",
    "  --pause <ms>         Pen-lift pause between strokes in milliseconds (0 to 5000)",
    "  --no-fit             Do not pan/zoom the viewport to fit the drawing",
    "  --no-wait            Return as soon as playback starts instead of waiting",
    "",
    "Exit codes: 0 finished, 1 error or rejected drawing, 2 playback stopped.",
  ].join("\n");
}

function parseArgs(argv) {
  const cmd = argv[0];
  const opts = {
    cmd,
    input: null,
    socket: null,
    file: null,
    mode: null,
    durationMs: null,
    pauseMs: null,
    fitToContent: null,
    wait: true,
    help: false,
    all: false,
    output: null,
    format: null,
  };

  let positionalOnly = false;
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--" && !positionalOnly) {
      positionalOnly = true;
      continue;
    }
    if (!positionalOnly && (arg === "-h" || arg === "--help")) {
      opts.help = true;
    } else if (arg === "--socket") {
      opts.socket = argv[++i] ?? null;
    } else if (arg === "--file") {
      opts.file = argv[++i] ?? null;
    } else if (arg === "--mode") {
      opts.mode = argv[++i] ?? null;
    } else if (arg === "--duration") {
      opts.durationMs = Number(argv[++i]);
    } else if (arg === "--pause") {
      opts.pauseMs = Number(argv[++i]);
    } else if (arg === "--no-fit") {
      opts.fitToContent = false;
    } else if (arg === "--no-wait") {
      opts.wait = false;
    } else if (arg === "--all") {
      opts.all = true;
    } else if (arg === "--output" || arg === "-o") {
      opts.output = argv[++i] ?? null;
      if (!opts.output) throw new Error("--output requires a path");
    } else if (arg === "--format") {
      opts.format = argv[++i] ?? null;
    } else if (positionalOnly || !arg.startsWith("-") || arg === "-") {
      if (opts.input !== null) throw new Error(`unexpected argument: ${arg}`);
      opts.input = arg;
    } else {
      throw new Error(`unknown option: ${arg}`);
    }
  }
  return opts;
}


function readBoundedInput(file) {
  checkInputConfinement(file, "input");
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new Error("not a regular file");
    if (stat.size > MAX_INPUT_BYTES) throw new Error(`input exceeds ${MAX_INPUT_BYTES} byte limit`);
    const chunks = [];
    let total = 0;
    const buffer = Buffer.alloc(65536);
    while (true) {
      const n = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (n === 0) break;
      total += n;
      if (total > MAX_INPUT_BYTES) throw new Error(`input exceeds ${MAX_INPUT_BYTES} byte limit`);
      chunks.push(Buffer.from(buffer.subarray(0, n)));
    }
    return Buffer.concat(chunks);
  } catch (err) {
    throw new Error(`cannot read input ${file}: ${err.message}`);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// Split a draw-strokes message into ordered chunks, each well below the 1 MiB line cap.
export function chunkDrawMessage(messageObj) {
  const strokes = messageObj.strokes;
  const groups = [];
  let current = [];
  let currentBytes = 2;
  for (const stroke of strokes) {
    const size = Buffer.byteLength(JSON.stringify(stroke), "utf8") + 1;
    if (current.length > 0 && currentBytes + size > CHUNK_TARGET_BYTES) {
      groups.push(current);
      current = [];
      currentBytes = 2;
    }
    current.push(stroke);
    currentBytes += size;
  }
  if (current.length > 0) groups.push(current);
  if (groups.length > MAX_DRAW_CHUNKS) {
    throw new Error(`drawing needs ${groups.length} chunks; the maximum is ${MAX_DRAW_CHUNKS}`);
  }
  const rest = { ...messageObj };
  delete rest.strokes;
  return groups.map((group, index) => {
    const chunk = {
      ...(index === 0 ? rest : {}),
      cmd: "draw-strokes-chunk",
      requestId: messageObj.requestId,
      chunkIndex: index,
      chunkCount: groups.length,
      strokes: group,
    };
    const line = JSON.stringify(chunk) + "\n";
    if (Buffer.byteLength(line, "utf8") > CHUNK_TARGET_BYTES + 64 * 1024) {
      throw new Error("a single stroke is too large for one control socket message");
    }
    return line;
  });
}

async function readInputText(inputPath) {
  if (inputPath && inputPath !== "-") {
    const data = readBoundedInput(inputPath);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(data);
    } catch {
      throw new Error("stroke JSON input is not valid UTF-8 text");
    }
  }
  if (process.stdin.isTTY) {
    throw new Error("no stroke JSON provided (pass a file path or pipe JSON on stdin)");
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    process.stdin.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_INPUT_BYTES) {
        process.stdin.destroy();
        reject(new Error(`stdin exceeds ${MAX_INPUT_BYTES} byte input limit`));
        return;
      }
      chunks.push(chunk);
    });
    process.stdin.on("end", () => {
      try {
        resolve(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
      } catch {
        reject(new Error("stroke JSON input is not valid UTF-8 text"));
      }
    });
    process.stdin.on("error", reject);
  });
}

function listCandidateSockets() {
  const dir = runtimeDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.startsWith("host-") && name.endsWith(".sock"))
    .map((name) => path.join(dir, name))
    .sort();
}

function probeSocket(sockPath) {
  return new Promise((resolve) => {
    const sock = net.createConnection(sockPath);
    let buf = "";
    let done = false;
    const finish = (info) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sock.destroy();
      resolve(info);
    };
    const timer = setTimeout(() => finish(null), PROBE_TIMEOUT_MS);
    sock.on("error", () => finish(null));
    sock.on("connect", () => {
      sock.write('{"cmd":"state"}\n');
    });
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      while (true) {
        const nl = buf.indexOf("\n");
        if (nl < 0) break;
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        try {
          const ev = JSON.parse(line);
          if (ev && ev.event === "ready") {
            finish({ socketPath: sockPath, kind: ev.kind || "", path: ev.path || null, pid: ev.pid });
            return;
          }
        } catch {
          // ignore malformed lines
        }
      }
    });
  });
}

async function resolveTargetSocket(opts) {
  if (opts.socket) {
    if (!fs.existsSync(opts.socket)) {
      throw new Error(`control socket not found: ${opts.socket}`);
    }
    return opts.socket;
  }

  const candidates = listCandidateSockets();
  if (candidates.length === 0) {
    throw new Error("no open Excalidraw canvas found (no running Excalidraw Offline window)");
  }

  const probed = (await Promise.all(candidates.map(probeSocket))).filter(Boolean);
  if (probed.length === 0) {
    throw new Error("no open Excalidraw canvas found (no responsive Excalidraw Offline window)");
  }

  if (opts.file) {
    let resolvedFile = opts.file;
    try {
      resolvedFile = fs.realpathSync(opts.file);
    } catch {
      resolvedFile = path.resolve(opts.file);
    }
    const match = probed.find((p) => p.path === resolvedFile || p.path === opts.file);
    if (!match) {
      throw new Error(`no open Excalidraw window has file: ${opts.file}`);
    }
    return match.socketPath;
  }

  const canvasWindow = probed.find((p) => p.kind === "file" || p.kind === "untitled");
  if (!canvasWindow) {
    throw new Error("no open Excalidraw canvas found (window is on the Start screen)");
  }
  return canvasWindow.socketPath;
}

async function runDrawStrokes(opts) {
  const rawText = await readInputText(opts.input);
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new Error(`invalid JSON input: ${err.message}`);
  }

  const payload = Array.isArray(parsed) ? { strokes: parsed } : { ...parsed };
  if (!Array.isArray(payload.strokes) || payload.strokes.length === 0) {
    throw new Error("payload must contain a non-empty strokes array");
  }
  if (opts.mode !== null) payload.mode = opts.mode;
  if (payload.mode !== undefined && payload.mode !== null && !["append", "replace"].includes(payload.mode)) {
    throw new Error("invalid mode: expected append or replace");
  }
  if (opts.durationMs !== null) {
    if (!Number.isFinite(opts.durationMs) || opts.durationMs < 0 || opts.durationMs > 120000) {
      throw new Error("--duration must be a number from 0 to 120000 milliseconds");
    }
    payload.durationMs = opts.durationMs;
  }
  if (opts.pauseMs !== null) {
    if (!Number.isFinite(opts.pauseMs) || opts.pauseMs < 0 || opts.pauseMs > 5000) {
      throw new Error("--pause must be a number from 0 to 5000 milliseconds");
    }
    payload.pauseMs = opts.pauseMs;
  }
  if (opts.fitToContent !== null) payload.fitToContent = opts.fitToContent;

  const requestId = crypto.randomUUID();
  const messageObj = { cmd: "draw-strokes", requestId, ...payload };
  const line = JSON.stringify(messageObj) + "\n";
  const byteLen = Buffer.byteLength(line, "utf8");
  if (byteLen > MAX_ASSEMBLED_BYTES) {
    throw new Error(`drawing exceeds the ${MAX_ASSEMBLED_BYTES} byte assembled size limit (${byteLen} bytes)`);
  }

  const sockPath = await resolveTargetSocket(opts);

  return new Promise((resolve, reject) => {
    const sock = net.createConnection(sockPath);
    let buf = "";
    let settled = false;

    const cleanup = () => {
      process.off("SIGINT", onSigint);
      sock.destroy();
    };
    const finishOk = (out) => {
      if (settled) return;
      settled = true;
      cleanup();
      process.stdout.write(JSON.stringify(out) + "\n");
      resolve(0);
    };
    const finishErr = (msg) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(msg));
    };

    const onSigint = () => {
      if (sock.writable) {
        sock.write(JSON.stringify({ cmd: "cancel-draw", requestId }) + "\n");
      }
    };
    process.on("SIGINT", onSigint);

    sock.on("error", (err) => finishErr(`socket error: ${err.message}`));
    sock.on("close", () => {
      if (!settled) finishErr("connection closed before playback completed");
    });
    sock.on("connect", () => {
      if (byteLen <= MAX_PAYLOAD_BYTES) {
        sock.write(line);
        return;
      }
      // Large drawing: upload in ordered chunks, each well below 1 MiB.
      // cancel-draw (Stop) from any client discards an unfinished upload.
      for (const chunkLine of chunkDrawMessage(messageObj)) sock.write(chunkLine);
    });
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      while (true) {
        const nl = buf.indexOf("\n");
        if (nl < 0) break;
        const rawLine = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        let ev;
        try {
          ev = JSON.parse(rawLine);
        } catch {
          continue;
        }
        if (!ev || ev.requestId !== requestId) continue;
        if (ev.event === "draw-error") {
          finishErr(ev.error || "draw-strokes rejected");
          return;
        }
        if (ev.event === "draw-started" && !opts.wait) {
          finishOk({ ok: true, started: true, strokeCount: ev.strokeCount ?? payload.strokes.length });
          return;
        }
        if (ev.event === "draw-finished") {
          finishOk({
            ok: true,
            completedStrokes: ev.completedStrokes ?? payload.strokes.length,
            totalStrokes: ev.totalStrokes ?? payload.strokes.length,
          });
          return;
        }
        if (ev.event === "draw-cancelled") {
          process.exitCode = 2;
          finishOk({
            ok: false,
            cancelled: true,
            completedStrokes: ev.completedStrokes ?? 0,
            totalStrokes: ev.totalStrokes ?? payload.strokes.length,
          });
          return;
        }
      }
    });
  });
}

async function runCancelDraw(opts) {
  const sockPath = await resolveTargetSocket(opts);
  return new Promise((resolve, reject) => {
    const sock = net.createConnection(sockPath);
    sock.on("error", (err) => reject(new Error(`socket error: ${err.message}`)));
    sock.on("connect", () => {
      sock.end(JSON.stringify({ cmd: "cancel-draw" }) + "\n", () => {
        process.stdout.write(JSON.stringify({ ok: true, cancelled: true }) + "\n");
        resolve(0);
      });
    });
  });
}


async function listWindows() {
  const candidates = listCandidateSockets();
  const probed = (await Promise.all(candidates.map(probeSocket))).filter(Boolean);
  return probed;
}

function queryCanvas(sockPath, cmd, extra = {}) {
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const sock = net.createConnection(sockPath);
    let buf = "";
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.destroy();
      if (err) reject(err); else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error(`${cmd} timed out waiting for the canvas`)), QUERY_TIMEOUT_MS);
    sock.on("error", (err) => finish(new Error(`socket error: ${err.message}`)));
    sock.on("close", () => finish(new Error("connection closed before the canvas replied")));
    sock.on("connect", () => sock.write(JSON.stringify({ cmd, requestId, ...extra }) + "\n"));
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      if (buf.length > MAX_SNAPSHOT_BYTES * 2) {
        finish(new Error("canvas reply exceeds the size limit"));
        return;
      }
      while (true) {
        const nl = buf.indexOf("\n");
        if (nl < 0) break;
        const rawLine = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        let ev;
        try { ev = JSON.parse(rawLine); } catch { continue; }
        if (!ev || ev.requestId !== requestId) continue;
        if (ev.event === cmd || ev.event === "snapshot-error" || ev.event === "draw-error") {
          finish(null, ev);
          return;
        }
      }
    });
  });
}

const MAX_SNAPSHOT_BYTES = 16 * 1024 * 1024;

async function runCanvasStatus(opts) {
  if (opts.all) {
    const windows = await listWindows();
    const out = [];
    for (const w of windows) {
      let detail = {};
      try {
        const ev = await queryCanvas(w.socketPath, "canvas-status");
        detail = { canvasOpen: ev.canvasOpen, elementCount: ev.elementCount, drawing: ev.drawing };
      } catch (err) {
        detail = { error: err.message };
      }
      out.push({ socket: w.socketPath, pid: w.pid, kind: w.kind, path: w.path, ...detail });
    }
    process.stdout.write(JSON.stringify({ ok: true, windows: out }) + "\n");
    return 0;
  }
  const sockPath = await resolveTargetSocket(opts);
  const ev = await queryCanvas(sockPath, "canvas-status");
  if (ev.event !== "canvas-status") throw new Error(ev.error || "canvas status failed");
  process.stdout.write(JSON.stringify({
    ok: true,
    socket: sockPath,
    canvasOpen: ev.canvasOpen,
    elementCount: ev.elementCount,
    drawing: ev.drawing,
    path: ev.path ?? null,
  }) + "\n");
  return ev.canvasOpen ? 0 : 1;
}

function writeSnapshotFile(target, data) {
  const resolved = path.resolve(target);
  let existing = null;
  try { existing = fs.lstatSync(resolved); } catch { existing = null; }
  if (existing && existing.isSymbolicLink()) throw new Error(`refusing to write snapshot through a symlink: ${target}`);
  if (existing && !existing.isFile()) throw new Error(`snapshot output is not a regular file: ${target}`);
  const tmp = path.join(path.dirname(resolved), `.${path.basename(resolved)}.exoff-${process.pid}.tmp`);
  try {
    fs.writeFileSync(tmp, data, { mode: 0o600, flag: "wx" });
    fs.renameSync(tmp, resolved);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw new Error(`cannot write snapshot ${target}: ${err.message}`);
  }
  return resolved;
}

async function runSnapshot(opts) {
  const format = opts.format ?? "png";
  if (!["png", "json"].includes(format)) throw new Error("invalid --format: expected png or json");
  const target = opts.output ?? (format === "png" ? "snapshot.png" : "snapshot.excalidraw");
  if (target === "-") throw new Error("snapshot --output must be a file path");
  const sockPath = await resolveTargetSocket(opts);
  const ev = await queryCanvas(sockPath, "snapshot", { format });
  if (ev.event !== "snapshot") throw new Error(ev.error || "snapshot failed");
  let data;
  if (format === "png") {
    if (typeof ev.data !== "string") throw new Error("snapshot reply did not include image data");
    data = Buffer.from(ev.data, "base64");
    if (data.length < 8 || !data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
      throw new Error("snapshot reply is not a PNG image");
    }
  } else {
    if (typeof ev.scene !== "string") throw new Error("snapshot reply did not include scene JSON");
    JSON.parse(ev.scene);
    data = Buffer.from(ev.scene.endsWith("\n") ? ev.scene : ev.scene + "\n", "utf8");
  }
  if (data.length > MAX_SNAPSHOT_BYTES) throw new Error("snapshot exceeds the 16 MiB size limit");
  const written = writeSnapshotFile(target, data);
  process.stdout.write(JSON.stringify({
    ok: true,
    path: written,
    format,
    bytes: data.length,
    elementCount: ev.elementCount,
    drawing: ev.drawing,
  }) + "\n");
  return 0;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(usage(opts.cmd) + "\n");
    process.exit(0);
  }
  if (opts.cmd === "draw-strokes") {
    const code = await runDrawStrokes(opts);
    process.exit(code);
  } else if (opts.cmd === "cancel-draw") {
    const code = await runCancelDraw(opts);
    process.exit(code);
  } else if (opts.cmd === "canvas-status") {
    process.exit(await runCanvasStatus(opts));
  } else if (opts.cmd === "snapshot") {
    process.exit(await runSnapshot(opts));
  } else {
    throw new Error(`unknown live-draw command: ${opts.cmd}`);
  }
}

import { pathToFileURL } from "node:url";

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href;
if (invokedDirectly) main().catch((err) => {
  process.stderr.write(`${process.argv[2] || "live-draw"}: ${err.message}\n`);
  process.exit(1);
});
