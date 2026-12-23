export interface SceneFile {
  id: string;
  mimeType: string;
  dataURL?: string;
  created?: number;
  lastRetrieved?: number;
}

export interface SceneInput {
  elements: ReadonlyArray<{ id?: string; isDeleted?: boolean } & Record<string, unknown>>;
  appState: Record<string, unknown>;
  files: Record<string, SceneFile | undefined>;
}

const EPHEMERAL_APP_STATE_KEYS = [
  "collaborators",
  "searchMatches",
  "isLoading",
  "errorMessage",
  "contextMenu",
  "openDialog",
  "openMenu",
  "openPopup",
  "toast",
  "fileHandle",
  "cursorButton",
  "multiElement",
  "newElement",
  "editingTextElement",
  "resizingElement",
  "selectionElement",
  "selectedLinearElement",
  "editingFrame",
  "frameToHighlight",
  "elementsToHighlight",
  "suggestedBinding",
  "snapLines",
  "activeEmbeddable",
  "croppingElementId",
  "isCropping",
  "isResizing",
  "isRotating",
  "selectedElementsAreBeingDragged",
  "scrolledOutside",
  "width",
  "height",
  "offsetLeft",
  "offsetTop",
  "showWelcomeScreen",
] as const;

export function sanitizeLoadedAppState(raw: Record<string, unknown> | null | undefined): Record<string, unknown> {
  if (!raw || typeof raw !== "object") return {};
  const cleaned: Record<string, unknown> = { ...raw };
  for (const key of EPHEMERAL_APP_STATE_KEYS) {
    delete cleaned[key];
  }
  return cleaned;
}

export function serializeScene(scene: SceneInput): string {
  const appState = { ...scene.appState };
  delete appState.collaborators;
  delete appState.searchMatches;
  const files: Record<string, SceneFile> = {};
  for (const [id, file] of Object.entries(scene.files)) {
    if (!file) continue;
    files[id] = {
      id: file.id,
      mimeType: file.mimeType,
      dataURL: file.dataURL,
      created: file.created,
      lastRetrieved: file.lastRetrieved,
    };
  }
  return JSON.stringify({
    elements: scene.elements.filter((element) => !element.isDeleted),
    appState,
    files,
  });
}

const PERSISTED_APP_STATE_KEYS = [
  "viewBackgroundColor",
  "gridSize",
  "gridStep",
  "gridModeEnabled",
] as const;

export function dirtySceneKey(scene: SceneInput): string {
  const appState: Record<string, unknown> = {};
  for (const key of PERSISTED_APP_STATE_KEYS) {
    if (scene.appState[key] !== undefined) {
      appState[key] = scene.appState[key];
    }
  }
  return serializeScene({ ...scene, appState });
}
