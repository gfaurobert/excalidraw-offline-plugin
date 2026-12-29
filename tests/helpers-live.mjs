import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "..");
export const CLI = path.join(ROOT, "bin", "excalidraw");

export async function mockHost() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exoff-compile-"));
  const socket = path.join(dir, "host.sock");
  const received = [];
  const server = net.createServer((conn) => {
    let buf = "";
    conn.on("data", (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const msg = JSON.parse(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
        received.push(msg);
        conn.write(JSON.stringify({ event: "draw-started", requestId: msg.requestId, strokeCount: msg.strokes.length }) + "\n");
        conn.write(JSON.stringify({ event: "draw-finished", requestId: msg.requestId, completedStrokes: msg.strokes.length, totalStrokes: msg.strokes.length }) + "\n");
      }
    });
  });
  await new Promise((resolve) => server.listen(socket, resolve));
  return {
    dir, socket, received,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function runCli(args, { input = "", env = {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn(CLI, args, {
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "", stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}
