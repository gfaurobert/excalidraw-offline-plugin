#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const MAX_PAYLOAD_BYTES = 1024 * 1024;
const PROBE_TIMEOUT_MS = 600;

function runtimeDir() {
  if (process.env.EXOFF_RUNTIME_DIR) return process.env.EXOFF_RUNTIME_DIR;
  const base = process.env.XDG_RUNTIME_DIR || "/tmp";
  return path.join(base, "gfaurobert.excalidraw-offline");
}

function usage(cmd) {
  if (cmd === "cancel-draw") {
    return "Usage: bin/excalidraw cancel-draw [--socket <path>] [--file <drawing.excalidraw>]";
  }
  return [
    "Usage: bin/excalidraw draw-strokes [strokes.json|-] [options]",
    "Options:",
    "  --socket <path>      Connect directly to a host control socket",
    "  --file <path>        Target the window displaying this .excalidraw file",
    "  --mode <mode>        append (default) or replace",
    "  --duration <ms>      Total playback duration in milliseconds",
    "  --pause <ms>         Pen-lift pause between strokes in milliseconds",
    "  --no-fit             Do not pan/zoom the viewport to fit the drawing",
    "  --no-wait            Return as soon as playback starts instead of waiting",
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
  };

  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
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
    } else if (!arg.startsWith("-") || arg === "-") {
      if (opts.input !== null) throw new Error(`unexpected argument: ${arg}`);
      opts.input = arg;
    } else {
      throw new Error(`unknown option: ${arg}`);
    }
  }
  return opts;
}

async function readInputText(inputPath) {
  if (inputPath && inputPath !== "-") {
    const stat = fs.statSync(inputPath);
    if (stat.size > MAX_PAYLOAD_BYTES) {
      throw new Error(`input exceeds 1 MiB control socket limit (${stat.size} bytes)`);
    }
    return fs.readFileSync(inputPath, "utf8");
  }
  if (process.stdin.isTTY) {
    throw new Error("no stroke JSON provided (pass a file path or pipe JSON on stdin)");
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    process.stdin.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_PAYLOAD_BYTES) {
        process.stdin.destroy();
        reject(new Error("stdin exceeds 1 MiB control socket limit"));
        return;
      }
      chunks.push(chunk);
    });
    process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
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
  if (opts.durationMs !== null) {
    if (!Number.isFinite(opts.durationMs) || opts.durationMs < 0) {
      throw new Error("--duration must be a non-negative number");
    }
    payload.durationMs = opts.durationMs;
  }
  if (opts.pauseMs !== null) {
    if (!Number.isFinite(opts.pauseMs) || opts.pauseMs < 0) {
      throw new Error("--pause must be a non-negative number");
    }
    payload.pauseMs = opts.pauseMs;
  }
  if (opts.fitToContent !== null) payload.fitToContent = opts.fitToContent;

  const requestId = crypto.randomUUID();
  const messageObj = { cmd: "draw-strokes", requestId, ...payload };
  const line = JSON.stringify(messageObj) + "\n";
  const byteLen = Buffer.byteLength(line, "utf8");
  if (byteLen > MAX_PAYLOAD_BYTES) {
    throw new Error(`serialized command exceeds 1 MiB control socket limit (${byteLen} bytes)`);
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
      sock.write(line);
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
  } else {
    throw new Error(`unknown live-draw command: ${opts.cmd}`);
  }
}

main().catch((err) => {
  process.stderr.write(`${process.argv[2] || "live-draw"}: ${err.message}\n`);
  process.exit(1);
});
