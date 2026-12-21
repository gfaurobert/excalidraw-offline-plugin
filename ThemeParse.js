.pragma library

var FALLBACK_THEME = {
  mode: "dark",
  background: "#1a1b26",
  dark_background: "#13141c",
  darker_background: "#0e0e14",
  foreground: "#a9b1d6",
  accent: "#7aa2f7",
  selection: "#292e42",
  muted: "#414868"
};

function isHexColor(value) {
  return typeof value === "string" && /^#[0-9A-Fa-f]{6}$/.test(value);
}

function stripComment(line) {
  var inQuote = false;
  var quote = "";
  var out = "";
  for (var i = 0; i < line.length; i++) {
    var ch = line.charAt(i);
    if ((ch === '"' || ch === "'") && (!inQuote || quote === ch)) {
      inQuote = !inQuote;
      quote = inQuote ? ch : "";
      out += ch;
      continue;
    }
    if (ch === "#" && !inQuote) break;
    out += ch;
  }
  return out;
}

function unquote(value) {
  if (value.length >= 2) {
    var first = value.charAt(0);
    var last = value.charAt(value.length - 1);
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1);
    }
  }
  return value;
}

function readTomlMap(text) {
  var values = {};
  var lines = String(text || "").split(/\r?\n/);
  for (var i = 0; i < lines.length; i++) {
    var line = stripComment(lines[i]).trim();
    if (!line) continue;
    var eq = line.indexOf("=");
    if (eq < 0) continue;
    var key = line.slice(0, eq).trim();
    var value = unquote(line.slice(eq + 1).trim());
    values[key] = value;
  }
  return values;
}

function resolveMode(values) {
  if (values.mode === "light" || values.mode === "dark") return values.mode;
  if (values.theme_type === "light" || values.theme_type === "dark") return values.theme_type;
  return "dark";
}

function resolveColor(values, key) {
  if (isHexColor(values[key])) return values[key];
  return FALLBACK_THEME[key];
}

function parseColorsToml(text) {
  var values = readTomlMap(text);
  var mode = resolveMode(values);
  return {
    mode: mode,
    excalidrawTheme: mode === "light" ? "light" : "dark",
    background: resolveColor(values, "background"),
    dark_background: resolveColor(values, "dark_background"),
    darker_background: resolveColor(values, "darker_background"),
    foreground: resolveColor(values, "foreground"),
    accent: resolveColor(values, "accent"),
    selection: resolveColor(values, "selection"),
    muted: resolveColor(values, "muted")
  };
}

function themeToJson(theme) {
  return JSON.stringify(theme);
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    FALLBACK_THEME: FALLBACK_THEME,
    parseColorsToml: parseColorsToml,
    themeToJson: themeToJson
  };
}
