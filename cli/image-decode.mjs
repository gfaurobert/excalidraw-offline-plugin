// Local image decoding. PNG is decoded in Node; other formats use installed Linux tools.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawnSync } from "node:child_process";
import { readBoundedFile } from "./sketch-io.mjs";

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_SOURCE_PIXELS = 40_000_000;
export const MAX_WORKING_SIDE = 1400;

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dimensions(width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error("unreadable image: invalid dimensions");
  }
  if (width > 20000 || height > 20000 || width * height > MAX_SOURCE_PIXELS) {
    throw new Error("image dimensions exceed limit (20000 per side, 40 megapixels)");
  }
  return { width, height };
}

export function detectFormat(buf) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "webp";
  const head = buf.subarray(0, Math.min(buf.length, 4096)).toString("utf8").replace(/^\uFEFF/, "");
  if (/^\s*(?:<\?(?:xml|xml-stylesheet)(?:\s|\?)[^>]*>\s*)*(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE(?:[^>\[]|\[[\s\S]*?\]>)*\s*)?<svg[\s>]/i.test(head)) return "svg";
  throw new Error("unsupported image format: expected PNG, JPEG, WebP or SVG");
}

export function decodePng(buf) {
  let offset = 8;
  let header = null, palette = null, transparency = null;
  const idat = [];
  let ended = false;
  while (offset + 12 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    if (offset + 12 + len > buf.length) throw new Error("unreadable PNG: truncated chunk");
    const type = buf.toString("ascii", offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + len);
    const expected = buf.readUInt32BE(offset + 8 + len);
    if (crc32(buf.subarray(offset + 4, offset + 8 + len)) !== expected) {
      throw new Error("unreadable PNG: checksum mismatch");
    }
    if (!header && type !== "IHDR") throw new Error("unreadable PNG: missing header");
    if (type === "IHDR") {
      if (header || len !== 13) throw new Error("unreadable PNG: invalid header");
      header = {
        ...dimensions(data.readUInt32BE(0), data.readUInt32BE(4)),
        depth: data[8], type: data[9], compression: data[10], filter: data[11], interlace: data[12],
      };
    } else if (type === "PLTE") palette = data;
    else if (type === "tRNS") transparency = data;
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") { ended = true; break; }
    offset += 12 + len;
  }
  if (!header || !ended || idat.length === 0) throw new Error("unreadable PNG: incomplete image");
  const { width, height, depth, type, interlace } = header;
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  const allowed = {
    0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16],
  }[type];
  if (!channels || !allowed.includes(depth) || header.compression !== 0 || header.filter !== 0 || interlace > 1) {
    throw new Error("unreadable PNG: invalid encoding");
  }
  if (type === 3 && (!palette || palette.length % 3 !== 0)) throw new Error("unreadable PNG: missing palette");

  const passes = interlace
    ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]
    : [[0, 0, 1, 1]];
  let expectedSize = 0;
  for (const [x0, y0, dx, dy] of passes) {
    const w = Math.max(0, Math.ceil((width - x0) / dx));
    const h = Math.max(0, Math.ceil((height - y0) / dy));
    if (w && h) expectedSize += h * (1 + Math.ceil(w * channels * depth / 8));
  }
  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: expectedSize + 1 });
  } catch (err) {
    throw new Error("unreadable PNG: " + err.message);
  }
  if (raw.length !== expectedSize) throw new Error("unreadable PNG: unexpected pixel data length");

  const rgba = new Uint8Array(width * height * 4);
  const bpp = Math.max(1, Math.ceil(channels * depth / 8));
  let pos = 0;
  for (const [x0, y0, dx, dy] of passes) {
    const w = Math.max(0, Math.ceil((width - x0) / dx));
    const h = Math.max(0, Math.ceil((height - y0) / dy));
    if (!w || !h) continue;
    const stride = Math.ceil(w * channels * depth / 8);
    let prev = new Uint8Array(stride);
    for (let y = 0; y < h; y++) {
      const filter = raw[pos++];
      const row = new Uint8Array(raw.subarray(pos, pos + stride));
      pos += stride;
      for (let x = 0; x < stride; x++) {
        const a = x >= bpp ? row[x - bpp] : 0;
        const b = prev[x];
        const c = x >= bpp ? prev[x - bpp] : 0;
        let add;
        switch (filter) {
          case 0: add = 0; break;
          case 1: add = a; break;
          case 2: add = b; break;
          case 3: add = (a + b) >> 1; break;
          case 4: {
            const p = a + b - c;
            const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
            add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
            break;
          }
          default: throw new Error("unreadable PNG: invalid row filter");
        }
        row[x] = (row[x] + add) & 255;
      }
      const sample = (x, ch) => {
        const i = x * channels + ch;
        if (depth === 8) return row[i];
        if (depth === 16) return (row[i * 2] << 8) | row[i * 2 + 1];
        const bit = i * depth;
        return (row[bit >> 3] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
      };
      const max = (1 << depth) - 1;
      const byte = (v) => depth === 16 ? v >> 8 : depth === 8 ? v : Math.round(v * 255 / max);
      for (let x = 0; x < w; x++) {
        const out = ((y0 + y * dy) * width + x0 + x * dx) * 4;
        let r, g, b, a = 255;
        if (type === 0) {
          const v = sample(x, 0);
          r = g = b = byte(v);
          if (transparency && transparency.length >= 2 && v === transparency.readUInt16BE(0)) a = 0;
        } else if (type === 2) {
          const vr = sample(x, 0), vg = sample(x, 1), vb = sample(x, 2);
          r = byte(vr); g = byte(vg); b = byte(vb);
          if (transparency && transparency.length >= 6 &&
              vr === transparency.readUInt16BE(0) && vg === transparency.readUInt16BE(2) &&
              vb === transparency.readUInt16BE(4)) a = 0;
        } else if (type === 3) {
          const i = sample(x, 0);
          if (i * 3 + 2 >= palette.length) throw new Error("unreadable PNG: invalid palette index");
          r = palette[i * 3]; g = palette[i * 3 + 1]; b = palette[i * 3 + 2];
          if (transparency && i < transparency.length) a = transparency[i];
        } else if (type === 4) {
          r = g = b = byte(sample(x, 0));
          a = byte(sample(x, 1));
        } else {
          r = byte(sample(x, 0)); g = byte(sample(x, 1)); b = byte(sample(x, 2)); a = byte(sample(x, 3));
        }
        rgba[out] = r; rgba[out + 1] = g; rgba[out + 2] = b; rgba[out + 3] = a;
      }
      prev = row;
    }
  }
  return { width, height, data: rgba };
}

function jpegSize(buf) {
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) throw new Error("unreadable JPEG: invalid marker");
    while (i < buf.length && buf[i] === 0xff) i++;
    const marker = buf[i++];
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (i + 2 > buf.length) break;
    const len = buf.readUInt16BE(i);
    if (len < 2 || i + len > buf.length) break;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      if (len < 8) break;
      return dimensions(buf.readUInt16BE(i + 5), buf.readUInt16BE(i + 3));
    }
    i += len;
  }
  throw new Error("unreadable JPEG: missing image dimensions");
}

function webpSize(buf) {
  if (buf.length < 30) throw new Error("unreadable WebP: truncated image");
  const type = buf.toString("ascii", 12, 16);
  if (type === "VP8X") return dimensions(1 + buf.readUIntLE(24, 3), 1 + buf.readUIntLE(27, 3));
  if (type === "VP8L") {
    if (buf[20] !== 0x2f) throw new Error("unreadable WebP: invalid header");
    const bits = buf.readUInt32LE(21);
    return dimensions(1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff));
  }
  if (type === "VP8") {
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) throw new Error("unreadable WebP: invalid frame");
    return dimensions(buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff);
  }
  throw new Error("unreadable WebP: unknown encoding");
}

function available(command) {
  const dirs = (process.env.PATH || "").split(path.delimiter);
  for (const dir of dirs) {
    if (!dir) continue;
    try {
      fs.accessSync(path.join(dir, command), fs.constants.X_OK);
      return true;
    } catch { /* Try the next directory. */ }
  }
  return false;
}

function run(command, args) {
  const res = spawnSync(command, args, {
    encoding: null,
    timeout: 20000,
    killSignal: "SIGKILL",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (res.error) throw new Error(command + " failed: " + res.error.message);
  if (res.status !== 0) {
    const detail = (res.stderr?.toString("utf8") || "").trim().split("\n").slice(-3).join(" ").slice(0, 500);
    throw new Error("unreadable image: " + command + " could not decode it" + (detail ? ": " + detail : ""));
  }
  return res.stdout;
}

function validateSvg(buf) {
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); }
  catch { throw new Error("unreadable SVG: expected UTF-8 text"); }
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error("unsupported SVG: document types and entities are not allowed");
  if (/<\?xml-stylesheet|<(?:[A-Za-z0-9_]+:)?include\b/i.test(text)) {
    throw new Error("unsupported SVG: stylesheets and includes are not allowed");
  }
  if (/@import/i.test(text)) throw new Error("unsupported SVG: external styles are not allowed");
  for (const m of text.matchAll(/(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const ref = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    if (!ref.startsWith("#")) throw new Error("unsupported SVG: external or embedded resources are not allowed");
  }
  for (const m of text.matchAll(/url\s*\(([^)]*)\)/gi)) {
    const ref = m[1].trim().replace(/^['"]|['"]$/g, "");
    if (!ref.startsWith("#")) throw new Error("unsupported SVG: external resources are not allowed");
  }
  if (/<\s*(?:script|foreignObject|image)\b/i.test(text)) {
    throw new Error("unsupported SVG: scripts, foreign objects and embedded images are not allowed");
  }
}

function decodeExternal(buf, format) {
  let size = null;
  if (format === "jpeg") size = jpegSize(buf);
  if (format === "webp") size = webpSize(buf);
  if (format === "svg") validateSvg(buf);

  const magick = available("magick") ? "magick" : available("convert") ? "convert" : null;
  const ffmpeg = available("ffmpeg");
  const rsvg = available("rsvg-convert");
  if (!magick && !ffmpeg && !(format === "svg" && rsvg)) {
    throw new Error("cannot decode " + format.toUpperCase() + ": install ImageMagick (sudo pacman -S imagemagick) or FFmpeg, or convert the image to PNG");
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exoff-trace-"));
  try {
    const input = path.join(dir, "input." + format);
    const output = path.join(dir, "output.png");
    fs.writeFileSync(input, buf, { mode: 0o600 });

    if (format === "svg") {
      if (rsvg) {
        run("rsvg-convert", ["--keep-aspect-ratio", "--width", String(MAX_WORKING_SIDE), "--height", String(MAX_WORKING_SIDE), "--format", "png", "--output", output, "--", input]);
        return decodePng(readBoundedFile(output, 64 * 1024 * 1024, "decoded image", { confine: false }));
      }
      if (!magick) throw new Error("cannot decode SVG: install librsvg (sudo pacman -S librsvg) or ImageMagick, or convert the image to PNG");
    }

    if (magick) {
      const args = [
        "-limit", "memory", "256MiB", "-limit", "map", "512MiB",
        "-limit", "disk", "1GiB", "-limit", "time", "20",
        "-limit", "width", "20000", "-limit", "height", "20000",
      ];
      if (format === "svg") args.push("-background", "white", "-density", "144");
      args.push(format + ":" + input + "[0]", "-auto-orient");
      args.push("-resize", MAX_WORKING_SIDE + "x" + MAX_WORKING_SIDE + ">", "png32:" + output);
      run(magick, args);
    } else {
      const scale = size && Math.max(size.width, size.height) > MAX_WORKING_SIDE
        ? ["-vf", "scale=" + MAX_WORKING_SIDE + ":" + MAX_WORKING_SIDE + ":force_original_aspect_ratio=decrease"]
        : [];
      run("ffmpeg", [
        "-v", "error", "-nostdin", "-protocol_whitelist", "file,pipe",
        "-f", format === "jpeg" ? "jpeg_pipe" : format === "webp" ? "webp_pipe" : "png_pipe",
        "-i", input, "-frames:v", "1", ...scale, "-pix_fmt", "rgba", "-y", output,
      ]);
    }
    return decodePng(readBoundedFile(output, 64 * 1024 * 1024, "decoded image", { confine: false }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Downscale large images by retaining the darkest composited pixel in each block,
// which preserves thin lines.
export function normalizeImage(image, invert = false) {
  const { width, height, data } = image;
  dimensions(width, height);
  if (!data || data.length !== width * height * 4) throw new Error("unreadable image: invalid pixel data");
  const k = Math.max(width, height) / MAX_WORKING_SIDE;
  if (k <= 1) return image;
  const w = Math.max(1, Math.round(width / k));
  const h = Math.max(1, Math.round(height / k));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const ya = Math.floor(y * height / h), yb = Math.max(ya + 1, Math.floor((y + 1) * height / h));
    for (let x = 0; x < w; x++) {
      const xa = Math.floor(x * width / w), xb = Math.max(xa + 1, Math.floor((x + 1) * width / w));
      let best = Infinity, bestIndex = 0;
      for (let yy = ya; yy < yb; yy++) {
        for (let xx = xa; xx < xb; xx++) {
          const i = (yy * width + xx) * 4;
          const a = data[i + 3] / 255;
          const bg = invert ? 0 : 255;
          const lum0 = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) * a + bg * (1 - a);
          const lum = invert ? 255 - lum0 : lum0;
          if (lum < best) { best = lum; bestIndex = i; }
        }
      }
      out.set(data.subarray(bestIndex, bestIndex + 4), (y * w + x) * 4);
    }
  }
  return { width: w, height: h, data: out };
}

export function decodeImageFile(file) {
  const buf = readBoundedFile(file, MAX_IMAGE_BYTES, "image");
  const format = detectFormat(buf);
  const image = format === "png" ? decodePng(buf) : decodeExternal(buf, format);
  return image;
}
