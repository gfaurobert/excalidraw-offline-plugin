const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function clone(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(clone);
  const out = {};
  for (const key of Object.keys(value)) out[key] = clone(value[key]);
  return out;
}

function load(name) {
  const source = fs.readFileSync(path.join(__dirname, "..", name), "utf8").replace(/^\s*\.pragma library\s*/, "");
  const module = { exports: {} };
  vm.runInNewContext(source, { module, exports: module.exports });
  const loaded = module.exports;
  const wrapped = {};
  for (const key of Object.keys(loaded)) {
    const value = loaded[key];
    wrapped[key] = typeof value === "function" ? (...args) => clone(value(...args)) : clone(value);
  }
  return wrapped;
}

describe("decideSpawn", () => {
  it("focuses an existing start window and an existing file window", () => {
    const wm = load("WindowMap.js");
    const map = {
      start: { path: null, pid: 11, kind: "start" },
      "/tmp/a.excalidraw": { path: "/tmp/a.excalidraw", pid: 12, kind: "file" },
    };
    assert.equal(wm.decideSpawn(map, { kind: "start" }).action, "focus");
    assert.equal(wm.decideSpawn(map, { kind: "open", path: "/tmp/a.excalidraw", exists: true }).action, "focus");
  });

  it("sends open to the start window when the file exists", () => {
    const wm = load("WindowMap.js");
    const map = { start: { path: null, pid: 11, kind: "start" } };
    const decision = wm.decideSpawn(map, { kind: "open", path: "/tmp/a.excalidraw", exists: true });
    assert.equal(decision.action, "sendOpen");
    assert.equal(decision.key, "start");
  });

  it("spawns for a missing start window, a new file window, and new()", () => {
    const wm = load("WindowMap.js");
    assert.equal(wm.decideSpawn({}, { kind: "start" }).action, "spawn");
    assert.equal(wm.decideSpawn({}, { kind: "open", path: "/tmp/a.excalidraw", exists: true }).action, "spawn");
    assert.equal(wm.decideSpawn({}, { kind: "new" }).action, "spawn");
  });

  it("errors when the open path is missing", () => {
    const wm = load("WindowMap.js");
    const decision = wm.decideSpawn({}, { kind: "open", path: "/tmp/missing.excalidraw", exists: false });
    assert.equal(decision.action, "error");
  });
});

describe("rekeyWindow", () => {
  it("moves a start window onto a file path", () => {
    const wm = load("WindowMap.js");
    const map = { start: { path: null, pid: 11, kind: "start" } };
    const result = wm.rekeyWindow(map, "start", "/tmp/a.excalidraw", 11);
    assert.equal(result.conflictKey, null);
    assert.equal(result.map["/tmp/a.excalidraw"].pid, 11);
    assert.equal(result.map.start, undefined);
  });

  it("reports a conflict when another window already owns the path", () => {
    const wm = load("WindowMap.js");
    const map = {
      start: { path: null, pid: 11, kind: "start" },
      "/tmp/a.excalidraw": { path: "/tmp/a.excalidraw", pid: 12, kind: "file" },
    };
    const result = wm.rekeyWindow(map, "start", "/tmp/a.excalidraw", 11);
    assert.equal(result.conflictKey, "/tmp/a.excalidraw");
    assert.equal(result.map.start.pid, 11);
  });
});
