import fs from "node:fs";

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
