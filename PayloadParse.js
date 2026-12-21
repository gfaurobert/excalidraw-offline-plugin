.pragma library

function parseSummonPayload(payloadJson) {
  var raw = String(payloadJson || "").trim();
  if (!raw) return { ok: true, path: null };
  var parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { ok: true, path: null };
  }
  if (!parsed || typeof parsed !== "object" || !parsed.path) return { ok: true, path: null };
  var path = String(parsed.path);
  if (path.charAt(0) !== "/") return { ok: false, error: "path must be absolute" };
  return { ok: true, path: path };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { parseSummonPayload: parseSummonPayload };
}
