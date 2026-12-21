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

export function serializeScene(scene: SceneInput): string {
  const appState = { ...scene.appState };
  delete appState.collaborators;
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

export function dirtySceneKey(scene: SceneInput): string {
  const appState = { ...scene.appState };
  delete appState.collaborators;
  delete appState.theme;
  delete appState.scrollX;
  delete appState.scrollY;
  delete appState.zoom;
  return serializeScene({ ...scene, appState });
}
