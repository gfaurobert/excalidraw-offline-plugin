import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const css = fs.readFileSync(path.join(root, "frontend/src/index.css"), "utf8");
const theme = fs.readFileSync(path.join(root, "frontend/src/lib/theme.ts"), "utf8");

test("light-theme export button keeps a real primary color", () => {
  assert.equal(css.includes("--color-primary: var(--color-primary)"), false);
  assert.match(css, /\.excalidraw[\s\S]*--color-primary:\s*var\(--exoff-accent/);
  assert.match(theme, /--exoff-accent/);
});

test("image download is routed through the native save picker", () => {
  const hook = fs.readFileSync(path.join(root, "frontend/src/offline-export-download-hook.ts"), "utf8");
  assert.match(hook, /showSaveFilePicker/);
  assert.match(hook, /saveExportBlob/);
});
