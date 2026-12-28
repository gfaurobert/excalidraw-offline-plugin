#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { LIMITS, num, styleValue, validateTransform, serializePayload } from "./stroke-common.mjs";
import { compileSketch } from "./sketch-compiler.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

function usage(cmd) {
  const trace = cmd === "trace-image";
  return [
    trace ? "Usage: bin/excalidraw trace-image <image> [options]" : "Usage: bin/excalidraw draw-sketch [sketch.txt|-] [options]",
    "By default, streams the result to the live canvas.",
    "Options:",
    "  --output <path>      Write stroke JSON to a file (- for stdout) without drawing",
    "  --live               Draw live; combine with --output to also save the JSON",
    "  --fit <x,y,w,h>      Fit uniformly and center within this canvas box",
    "  --translate <dx,dy>  Translate the drawing",
    "  --scale <s|sx,sy>    Scale around the origin (negative values mirror)",
    "  --rotate <degrees>   Rotate clockwise around the origin",
    ...(trace ? [
      "  --threshold <0-255>  Ink threshold (default 160)",
      "  --invert             Trace light lines on a dark background",
      "  --colors             Preserve the image's line colors",
      "  --color <hex>        Use one color for all strokes",
      "  --width <n>          Stroke width (default 2)",
      "  --opacity <0-100>    Stroke opacity",
      "  --roughness <0-3>    Stroke roughness",
      "  --min-noise <n>      Remove connected ink smaller than n pixels (default 8)",
      "  --simplify <n>       Simplification tolerance in working pixels (default 0.8)",
      "  --order <order>      artist (default), travel, or none",
      "  --max-strokes <n>    Reduce the stroke budget (maximum 500)",
      "  --max-points <n>     Reduce the total point budget (maximum 32768)",
    ] : [
      "  --tolerance <n>      Curve sampling tolerance (default 0.35)",
    ]),
    "  --socket <path>      Connect directly to a host control socket",
    "  --file <path>        Target the window displaying this .excalidraw file",
    "  --mode <mode>        append (default) or replace",
    "  --duration <ms>      Total playback duration in milliseconds",
    "  --pause <ms>         Pen-lift pause between strokes in milliseconds",
    "  --no-fit             Do not pan/zoom the viewport to fit the drawing",
    "  --no-wait            Return as soon as playback starts instead of waiting",
    "Transforms are applied in this order: scale, rotate, translate, fit.",
    "Grammar and image guidance: docs/live-drawing.md",
  ].join("\n");
}

function parseNumber(text, name) {
  if (typeof text !== "string" || !/^[+-]?(?:(?:\d+(?:\.\d*)?)|(?:\.\d+))(?:[eE][+-]?\d+)?$/.test(text.trim())) {
    throw new Error(`invalid ${name}: expected a finite number, got ${JSON.stringify(text)}`);
  }
  const value = Number(text);
  if (!Number.isFinite(value)) throw new Error(`invalid ${name}: non-finite number`);
  return value;
}

function parseArgs(argv) {
  const cmd = argv[0];
  const trace = cmd === "trace-image";
  const values = new Set([
    "--output", "--fit", "--translate", "--scale", "--rotate",
    "--socket", "--file", "--mode", "--duration", "--pause",
    ...(trace
      ? ["--threshold", "--color", "--width", "--opacity", "--roughness", "--min-noise", "--simplify", "--order", "--max-strokes", "--max-points"]
      : ["--tolerance"]),
  ]);
  const flags = new Set(["--live", "--no-fit", "--no-wait", "--help", "-h", ...(trace ? ["--invert", "--colors"] : [])]);
  const opts = { cmd, input: null, values: new Map(), flags: new Set() };
  let positionalOnly = false;
  for (let i = 1; i < argv.length; i++) {
    let arg = argv[i];
    if (arg === "--" && !positionalOnly) { positionalOnly = true; continue; }
    if (positionalOnly || arg === "-" || !arg.startsWith("-")) {
      if (opts.input !== null) throw new Error(`unexpected argument: ${arg}`);
      opts.input = arg;
      continue;
    }
    if (arg === "-o") arg = "--output";
    let inline;
    const eq = arg.indexOf("=");
    if (arg.startsWith("--") && eq >= 0) {
      inline = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    if (flags.has(arg)) {
      if (inline !== undefined) throw new Error(`${arg} does not take a value`);
      opts.flags.add(arg);
    } else if (values.has(arg)) {
      if (opts.values.has(arg)) throw new Error(`duplicate option: ${arg}`);
      const value = inline !== undefined ? inline : argv[++i];
      if (value === undefined || value === "" || (inline === undefined && value.startsWith("--"))) {
        throw new Error(`${arg} requires a value`);
      }
      opts.values.set(arg, value);
    } else {
      throw new Error(`unknown option: ${arg}`);
    }
  }
  return opts;
}

export function readBoundedFile(file, maxBytes, label = "input") {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new Error("not a regular file");
    if (stat.size > maxBytes) throw new Error(`${label} exceeds ${maxBytes} byte limit`);
    const chunks = [];
    let total = 0;
    const buffer = Buffer.alloc(Math.min(65536, maxBytes + 1));
    while (true) {
      const n = fs.readSync(fd, buffer, 0, Math.min(buffer.length, maxBytes + 1 - total), null);
      if (n === 0) break;
      total += n;
      if (total > maxBytes) throw new Error(`${label} exceeds ${maxBytes} byte limit`);
      chunks.push(Buffer.from(buffer.subarray(0, n)));
    }
    return Buffer.concat(chunks);
  } catch (err) {
    throw new Error(`cannot read ${label} ${file}: ${err.message}`);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

async function readSketch(input) {
  let data;
  if (input && input !== "-") {
    data = readBoundedFile(input, LIMITS.payloadBytes, "sketch");
  } else {
    if (process.stdin.isTTY) throw new Error("no sketch provided (pass a file path or pipe a sketch on stdin)");
    const chunks = [];
    let total = 0;
    for await (const chunk of process.stdin) {
      total += chunk.length;
      if (total > LIMITS.payloadBytes) throw new Error("sketch stdin exceeds 1 MiB limit");
      chunks.push(chunk);
    }
    data = Buffer.concat(chunks);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    throw new Error("sketch input is not valid UTF-8 text");
  }
}

function sameFile(a, b) {
  if (!a || !b || a === "-" || b === "-") return false;
  try {
    const x = fs.statSync(a), y = fs.statSync(b);
    return x.dev === y.dev && x.ino === y.ino;
  } catch {
    return path.resolve(a) === path.resolve(b);
  }
}

function sendLive(payload, opts) {
  const args = [path.join(HERE, "live-draw.mjs"), "draw-strokes", "-"];
  for (const key of ["--socket", "--file", "--mode", "--duration", "--pause"]) {
    if (opts.values.has(key)) args.push(key, opts.values.get(key));
  }
  for (const key of ["--no-fit", "--no-wait"]) if (opts.flags.has(key)) args.push(key);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: ["pipe", "inherit", "inherit"] });
    const interrupt = () => child.kill("SIGINT");
    const terminate = () => child.kill("SIGTERM");
    process.on("SIGINT", interrupt);
    process.on("SIGTERM", terminate);
    const cleanup = () => {
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", terminate);
    };
    child.on("error", (err) => { cleanup(); reject(err); });
    child.on("close", (code, signal) => {
      cleanup();
      resolve(code ?? (signal ? 1 : 0));
    });
    child.stdin.on("error", () => { /* The child reports its own error. */ });
    child.stdin.end(JSON.stringify(payload));
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.flags.has("--help") || opts.flags.has("-h")) {
    process.stdout.write(usage(opts.cmd) + "\n");
    return 0;
  }
  const v = opts.values;
  const transforms = [];
  for (const type of ["scale", "rotate", "translate", "fit"]) {
    if (v.has(`--${type}`)) {
      const values = v.get(`--${type}`).split(",").map((x) => parseNumber(x, `--${type}`));
      transforms.push(validateTransform({ type, values }));
    }
  }
  if (v.has("--mode") && !["append", "replace"].includes(v.get("--mode"))) {
    throw new Error("invalid --mode: expected append or replace");
  }
  if (v.has("--duration")) num(parseNumber(v.get("--duration"), "--duration"), "--duration", 0, LIMITS.durationMs);
  if (v.has("--pause")) num(parseNumber(v.get("--pause"), "--pause"), "--pause", 0, LIMITS.pauseMs);

  const output = v.get("--output");
  if (output !== undefined && sameFile(output, opts.input)) {
    throw new Error("output file must differ from the input file");
  }

  let payload;
  if (opts.cmd === "draw-sketch") {
    const compileOptions = { transforms };
    if (v.has("--tolerance")) compileOptions.tolerance = num(parseNumber(v.get("--tolerance"), "--tolerance"), "--tolerance", 0.01, 100);
    payload = compileSketch(await readSketch(opts.input), compileOptions);
  } else if (opts.cmd === "trace-image") {
    if (!opts.input || opts.input === "-") throw new Error("no image provided (pass a PNG, JPEG, WebP or SVG file)");
    const { traceImageFile } = await import("./line-tracer.mjs");
    const trace = { transforms, invert: opts.flags.has("--invert"), colors: opts.flags.has("--colors") };
    const numeric = {
      "--threshold": ["threshold", 0, 255],
      "--min-noise": ["minNoise", 0, 100000],
      "--simplify": ["simplify", 0, 100],
      "--max-strokes": ["maxStrokes", 1, LIMITS.strokes],
      "--max-points": ["maxPoints", 2, LIMITS.totalPoints],
    };
    for (const [flag, [key, min, max]] of Object.entries(numeric)) {
      if (v.has(flag)) {
        trace[key] = num(parseNumber(v.get(flag), flag), flag, min, max);
        if (["minNoise", "maxStrokes", "maxPoints"].includes(key) && !Number.isInteger(trace[key])) {
          throw new Error(`invalid ${flag}: expected an integer`);
        }
      }
    }
    trace.style = {};
    for (const key of ["color", "width", "opacity", "roughness"]) {
      if (v.has(`--${key}`)) {
        const raw = v.get(`--${key}`);
        trace.style[key] = styleValue(key, key === "color" ? raw : parseNumber(raw, `--${key}`));
      }
    }
    if (trace.colors && trace.style.color !== undefined) throw new Error("--colors and --color cannot be combined");
    if (v.has("--order")) {
      trace.order = v.get("--order");
      if (!["artist", "travel", "none"].includes(trace.order)) throw new Error("invalid --order: expected artist, travel or none");
    }
    const result = traceImageFile(opts.input, trace);
    payload = result.payload;
    for (const warning of result.warnings ?? []) process.stderr.write(`trace-image: ${warning}\n`);
  } else {
    throw new Error(`unknown command: ${opts.cmd}`);
  }

  if (v.has("--mode")) payload.mode = v.get("--mode");
  if (v.has("--duration")) payload.durationMs = Number(v.get("--duration"));
  if (v.has("--pause")) payload.pauseMs = Number(v.get("--pause"));
  if (opts.flags.has("--no-fit")) payload.fitToContent = false;
  if (serializePayload(payload) > LIMITS.payloadBytes) throw new Error("serialized command exceeds 1 MiB control socket limit");

  const json = JSON.stringify(payload);
  if (output === "-") process.stdout.write(json + "\n");
  else if (output !== undefined) {
    try { fs.writeFileSync(output, json + "\n"); }
    catch (err) { throw new Error(`cannot write output ${output}: ${err.message}`); }
  }

  if (payload.strokes.length === 0) {
    process.stderr.write("trace-image: no lines found; the image is blank or contains no detectable ink. Nothing was drawn.\n");
    return 0;
  }
  if (output !== undefined && !opts.flags.has("--live")) return 0;
  return sendLive(payload, opts);
}

main().then(
  (code) => { process.exitCode = code; },
  (err) => {
    process.stderr.write(`${process.argv[2] || "sketch"}: ${err.message}\n`);
    process.exitCode = 1;
  },
);
