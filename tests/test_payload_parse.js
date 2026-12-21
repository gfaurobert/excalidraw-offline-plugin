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

describe("parseSummonPayload", () => {
  it("opens the start screen for empty, {}, and invalid JSON", () => {
    const payload = load("PayloadParse.js");
    assert.deepEqual(payload.parseSummonPayload(""), { ok: true, path: null });
    assert.deepEqual(payload.parseSummonPayload("{}"), { ok: true, path: null });
    assert.deepEqual(payload.parseSummonPayload("not-json"), { ok: true, path: null });
  });

  it("accepts an absolute path", () => {
    const payload = load("PayloadParse.js");
    assert.deepEqual(payload.parseSummonPayload('{"path":"/abs/diagram.excalidraw"}'), {
      ok: true,
      path: "/abs/diagram.excalidraw",
    });
  });

  it("rejects a relative path", () => {
    const payload = load("PayloadParse.js");
    assert.equal(payload.parseSummonPayload('{"path":"diagram.excalidraw"}').ok, false);
  });
});
