export interface BridgeResult {
  ok: boolean;
  error?: string;
  [key: string]: unknown;
}

interface QtSlot {
  (...args: Array<string | ((result: string) => void)>): void;
}

interface ExoffBridgeObject {
  readScene: QtSlot;
  writeScene: QtSlot;
  autosaveScene: QtSlot;
  pickOpen: QtSlot;
  pickSave: QtSlot;
  pickExport: QtSlot;
  writeExport: QtSlot;
  confirmUnsaved: QtSlot;
  listRecent: QtSlot;
  touchRecent: QtSlot;
  removeRecent: QtSlot;
  readLibrary: QtSlot;
  writeLibrary: QtSlot;
  setWindowTitle: QtSlot;
  log: QtSlot;
  closeWindow: QtSlot;
  ready: QtSlot;
  diskSha256: QtSlot;
  setDocumentPath: QtSlot;
  beginUntitled: QtSlot;
  appInfo: QtSlot;
  pickFolder: QtSlot;
  installSkill: QtSlot;
  reportDrawEvent: QtSlot;
  themeChanged: { connect: (cb: (themeJson: string) => void) => void };
  fileChanged: { connect: (cb: (payloadJson: string) => void) => void };
  assetChanged: { connect: (cb: (payloadJson: string) => void) => void };
  controlCommand: { connect: (cb: (payloadJson: string) => void) => void };
}

declare global {
  interface Window {
    QWebChannel?: new (
      transport: unknown,
      callback: (channel: { objects: { exoffBridge: ExoffBridgeObject } }) => void,
    ) => void;
    qt?: { webChannelTransport: unknown };
    __EXOFF_LAUNCH__?: { file: string; isNew: boolean };
  }
}

let bridgeObject: ExoffBridgeObject | null = null;

export function parseBridgeJson<T extends BridgeResult>(raw: string): T {
  const parsed = JSON.parse(raw) as T;
  if (parsed.ok === false) {
    throw new Error(parsed.error ?? "bridge call failed");
  }
  return parsed;
}

function callSlot<T extends BridgeResult>(method: keyof ExoffBridgeObject, args: string[]): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!bridgeObject) {
      reject(new Error("exoffBridge is not connected"));
      return;
    }
    const slot = bridgeObject[method];
    if (typeof slot !== "function") {
      reject(new Error(`missing slot ${String(method)}`));
      return;
    }
    (slot as QtSlot)(...args, (result: string) => {
      try {
        resolve(parseBridgeJson<T>(result));
      } catch (error) {
        reject(error);
      }
    });
  });
}

export function connectBridge(): Promise<ExoffBridgeObject> {
  return new Promise((resolve, reject) => {
    const start = () => {
      if (!window.QWebChannel || !window.qt?.webChannelTransport) {
        reject(new Error("QWebChannel is unavailable"));
        return;
      }
      new window.QWebChannel(window.qt.webChannelTransport, (channel) => {
        bridgeObject = channel.objects.exoffBridge;
        resolve(bridgeObject);
      });
    };
    if (window.QWebChannel) {
      start();
      return;
    }
    const script = document.createElement("script");
    script.src = "qrc:///qtwebchannel/qwebchannel.js";
    script.onload = start;
    script.onerror = () => reject(new Error("failed to load qwebchannel.js"));
    document.head.appendChild(script);
  });
}

export function onThemeChanged(cb: (themeJson: string) => void): void {
  bridgeObject?.themeChanged.connect(cb);
}
export function onFileChanged(cb: (payloadJson: string) => void): void {
  bridgeObject?.fileChanged.connect(cb);
}
export function onAssetChanged(cb: (payloadJson: string) => void): void {
  bridgeObject?.assetChanged.connect(cb);
}
export function onControlCommand(cb: (payloadJson: string) => void): void {
  bridgeObject?.controlCommand.connect(cb);
}

export const readScene = (path: string) => callSlot("readScene", [path]);
export const writeScene = (path: string, sceneJson: string) => callSlot("writeScene", [path, sceneJson]);
export function autosaveScene(path: string, sceneJson: string): Promise<BridgeResult> {
  return new Promise((resolve, reject) => {
    if (!bridgeObject) {
      reject(new Error("exoffBridge is not connected"));
      return;
    }
    bridgeObject.autosaveScene(path, sceneJson, (result: string) => {
      resolve(JSON.parse(result) as BridgeResult);
    });
  });
}
export const pickOpen = () => callSlot("pickOpen", []);
export const pickSave = (suggestedPath: string) => callSlot("pickSave", [suggestedPath]);
export const pickExport = (suggestedPath: string, format: string) => callSlot("pickExport", [suggestedPath, format]);
export const writeExport = (path: string, base64: string, format: string) => callSlot("writeExport", [path, base64, format]);
export const confirmUnsaved = (filename: string) => callSlot<{ ok: true; choice: "save" | "discard" | "cancel" }>("confirmUnsaved", [filename]);
export const listRecent = () => callSlot<{ ok: true; paths: string[] }>("listRecent", []);
export const touchRecent = (path: string) => callSlot("touchRecent", [path]);
export const removeRecent = (path: string) => callSlot("removeRecent", [path]);
export const readLibrary = () => callSlot<{ ok: true; libraryJson: string }>("readLibrary", []);
export const writeLibrary = (libraryJson: string) => callSlot("writeLibrary", [libraryJson]);
export const setWindowTitle = (title: string) => callSlot("setWindowTitle", [title]);
export const log = (level: string, message: string) => callSlot("log", [level, message]);
export const closeWindow = () => callSlot("closeWindow", []);
export const ready = () => callSlot("ready", []);
export const setDocumentPath = (path: string) => callSlot("setDocumentPath", [path]);
export const beginUntitled = () => callSlot("beginUntitled", []);

export interface AppInfoResult extends BridgeResult {
  pluginVersion: string;
  excalidrawVersion: string;
  qtVersion: string;
  runtime: string;
  homeDir: string;
  configDir: string;
  skillsDir: string;
  skillsAvailable: boolean;
}
export const appInfo = () => callSlot<AppInfoResult>("appInfo", []);
export const pickFolder = () => callSlot<{ ok: true; cancelled: boolean; path: string }>("pickFolder", []);
export const installSkill = (targets: string[]) => callSlot<{ ok: true; installed: string[] }>("installSkill", [JSON.stringify(targets)]);
export const reportDrawEvent = (event: Record<string, unknown>) => callSlot("reportDrawEvent", [JSON.stringify(event)]);
