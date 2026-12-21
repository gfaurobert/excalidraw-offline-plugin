.pragma library

function cloneMap(map) {
  var next = {};
  for (var key in map) next[key] = map[key];
  return next;
}

function decideSpawn(map, request) {
  if (request.kind === "start") {
    if (map.start) return { action: "focus", key: "start", error: "" };
    return { action: "spawn", key: "start", error: "" };
  }
  if (request.kind === "new") {
    return { action: "spawn", key: "untitled", error: "" };
  }
  if (request.kind === "open") {
    if (!request.exists) return { action: "error", key: "", error: "file missing" };
    if (map[request.path]) return { action: "focus", key: request.path, error: "" };
    if (map.start) return { action: "sendOpen", key: "start", error: "" };
    return { action: "spawn", key: request.path, error: "" };
  }
  return { action: "error", key: "", error: "unknown request" };
}

function rekeyWindow(map, fromKey, toPath, pid) {
  var next = cloneMap(map);
  var entry = next[fromKey];
  if (!entry) return { map: next, conflictKey: null };
  var targetKey = toPath ? toPath : "start";
  if (next[targetKey] && next[targetKey].pid !== pid) {
    return { map: map, conflictKey: targetKey };
  }
  delete next[fromKey];
  next[targetKey] = {
    path: toPath,
    pid: pid,
    kind: toPath ? "file" : "start"
  };
  return { map: next, conflictKey: null };
}

function removePid(map, pid) {
  var next = {};
  for (var key in map) {
    if (map[key].pid !== pid) next[key] = map[key];
  }
  return next;
}

function listWindows(map) {
  var windows = [];
  for (var key in map) {
    windows.push({
      path: map[key].path,
      pid: map[key].pid,
      kind: map[key].kind
    });
  }
  return windows;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    decideSpawn: decideSpawn,
    rekeyWindow: rekeyWindow,
    removePid: removePid,
    listWindows: listWindows
  };
}
