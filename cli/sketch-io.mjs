import fs from "node:fs";
import path from "node:path";

// Optional confinement for sketch and image inputs.
// When EXOFF_INPUT_ROOT is set, inputs must resolve (after following symlinks)
// to a regular file inside that directory. Without it, any regular file the
// calling user can read is accepted, which is normal for a local CLI.
export function checkInputConfinement(file, label = "input") {
  const root = process.env.EXOFF_INPUT_ROOT;
  if (!root) return;
  let rootReal;
  try {
    rootReal = fs.realpathSync(root);
  } catch (err) {
    throw new Error(`cannot use EXOFF_INPUT_ROOT ${root}: ${err.message}`);
  }
  let real;
  try {
    real = fs.realpathSync(file);
  } catch (err) {
    throw new Error(`cannot read ${label} ${file}: ${err.message}`);
  }
  const rel = path.relative(rootReal, real);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`${label} path is outside the allowed input root: ${file}`);
  }
}

export function readBoundedFile(file, maxBytes, label = "input", { confine = true } = {}) {
  if (confine) checkInputConfinement(file, label);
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
    if (err.message && err.message.includes("outside the allowed input root")) throw err;
    throw new Error(`cannot read ${label} ${file}: ${err.message}`);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
