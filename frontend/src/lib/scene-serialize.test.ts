import { describe, expect, it } from "vitest";
import { dirtySceneKey, sanitizeLoadedAppState, serializeScene } from "./scene-serialize";

describe("serializeScene", () => {
  it("builds a dirty key that ignores theme, collaborators, and viewport", () => {
    const scene = {
      elements: [{ id: "a", isDeleted: false }],
      appState: { theme: "dark", collaborators: { x: 1 }, scrollX: 10, scrollY: 20, zoom: { value: 1 }, viewBackgroundColor: "#fff" },
      files: {},
    };
    const shifted = {
      ...scene,
      appState: { ...scene.appState, theme: "light", scrollX: 40, zoom: { value: 2 } },
    };
    expect(dirtySceneKey(scene)).toBe(dirtySceneKey(shifted));
  });

  it("strips collaborators and keeps file data URLs for the host write", () => {
    const json = serializeScene({
      elements: [{ id: "a", isDeleted: false }, { id: "b", isDeleted: true }],
      appState: { viewBackgroundColor: "#fff", collaborators: { x: 1 }, theme: "dark" },
      files: {
        img: { id: "img", mimeType: "image/png", dataURL: "data:image/png;base64,xx", created: 1 },
      },
    });
    const parsed = JSON.parse(json);
    expect(parsed.elements).toHaveLength(1);
    expect(parsed.appState.collaborators).toBeUndefined();
    expect(parsed.files.img.dataURL).toContain("data:image/png");
  });
});

it("sanitizeLoadedAppState strips searchMatches array and ephemeral UI keys", () => {
  const cleaned = sanitizeLoadedAppState({
    searchMatches: [],
    collaborators: {},
    isLoading: true,
    viewBackgroundColor: "#ffffff",
    zoom: { value: 1 },
  });
  expect(cleaned.searchMatches).toBeUndefined();
  expect(cleaned.collaborators).toBeUndefined();
  expect(cleaned.isLoading).toBeUndefined();
  expect(cleaned.viewBackgroundColor).toBe("#ffffff");
  expect(cleaned.zoom).toEqual({ value: 1 });
});

it("dirtySceneKey ignores ephemeral Excalidraw UI and layout appState keys", () => {
  const raw = {
    elements: [{ id: "a", isDeleted: false }],
    appState: { viewBackgroundColor: "#ffffff", gridSize: 20 },
    files: {},
  };
  const hydrated = {
    ...raw,
    appState: {
      ...raw.appState,
      width: 1280,
      height: 800,
      offsetLeft: 0,
      offsetTop: 32,
      selectedElementIds: { a: true },
      hoveredElementIds: {},
      activeTool: { type: "selection" },
      cursorButton: "up",
      currentItemStrokeColor: "#1e1e1e",
      viewModeEnabled: false,
    },
  };
  expect(dirtySceneKey(raw)).toBe(dirtySceneKey(hydrated));

  const editedBg = {
    ...hydrated,
    appState: { ...hydrated.appState, viewBackgroundColor: "#000000" },
  };
  expect(dirtySceneKey(editedBg)).not.toBe(dirtySceneKey(hydrated));
});
