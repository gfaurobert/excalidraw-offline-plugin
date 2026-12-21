const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadThemeParse() {
  const source = fs.readFileSync(path.join(__dirname, "..", "ThemeParse.js"), "utf8")
    .replace(/^\s*\.pragma library\s*/, "");
  const module = { exports: {} };
  vm.runInNewContext(source, { module, exports: module.exports });
  const loaded = module.exports;
  return {
    FALLBACK_THEME: { ...loaded.FALLBACK_THEME },
    parseColorsToml: (text) => ({ ...loaded.parseColorsToml(text) }),
    themeToJson: (theme) => loaded.themeToJson(theme),
  };
}

const themeParse = loadThemeParse();

function fixture(name) {
  return fs.readFileSync(path.join(__dirname, "fixtures", name), "utf8");
}

describe("parseColorsToml", () => {
  it("reads every consumed key from a complete dark theme", () => {
    const theme = themeParse.parseColorsToml(fixture("colors-dark.toml"));
    assert.equal(theme.mode, "dark");
    assert.equal(theme.excalidrawTheme, "dark");
    assert.equal(theme.background, "#1a1b26");
    assert.equal(theme.dark_background, "#13141c");
    assert.equal(theme.darker_background, "#0e0e14");
    assert.equal(theme.foreground, "#a9b1d6");
    assert.equal(theme.accent, "#7aa2f7");
    assert.equal(theme.selection, "#292e42");
    assert.equal(theme.muted, "#414868");
  });

  it("uses legacy theme_type when mode is missing and maps light", () => {
    const theme = themeParse.parseColorsToml(fixture("colors-legacy.toml"));
    assert.equal(theme.mode, "light");
    assert.equal(theme.excalidrawTheme, "light");
    assert.equal(theme.background, "#ffffff");
    assert.equal(theme.foreground, "#1e1e1e");
    assert.equal(theme.accent, "#1971c2");
    assert.equal(theme.dark_background, themeParse.FALLBACK_THEME.dark_background);
  });

  it("treats a missing mode and missing theme_type as dark", () => {
    const theme = themeParse.parseColorsToml('background = "#1a1b26"\n');
    assert.equal(theme.mode, "dark");
    assert.equal(theme.excalidrawTheme, "dark");
  });

  it("ignores invalid mode and invalid color keys and uses fallbacks", () => {
    const theme = themeParse.parseColorsToml(fixture("colors-invalid.toml"));
    assert.equal(theme.mode, "dark");
    assert.equal(theme.background, themeParse.FALLBACK_THEME.background);
    assert.equal(theme.dark_background, "#13141c");
    assert.equal(theme.darker_background, themeParse.FALLBACK_THEME.darker_background);
  });

  it("returns the fallback theme for empty input", () => {
    const theme = themeParse.parseColorsToml("");
    assert.deepEqual(theme, {
      ...themeParse.FALLBACK_THEME,
      excalidrawTheme: "dark",
    });
  });

  it("serializes the resolved theme as JSON", () => {
    const theme = themeParse.parseColorsToml(fixture("colors-dark.toml"));
    const parsed = JSON.parse(themeParse.themeToJson(theme));
    assert.equal(parsed.accent, "#7aa2f7");
    assert.equal(parsed.excalidrawTheme, "dark");
  });
});
