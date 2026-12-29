import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CaptureUpdateAction, Excalidraw, exportScene } from "@excalidraw/excalidraw";
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI, LibraryItems } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { StartScreen } from "./StartScreen";
import { Header } from "./Header";
import { ConflictPrompt } from "./ConflictPrompt";
import { CommandPalette, type CommandAction } from "./CommandPalette";
import { SkillsModal } from "./SkillsModal";
import { InfoModal } from "./InfoModal";
import { LiveDrawBanner } from "./LiveDrawBanner";
import { LiveStrokePlayer, type DrawStrokesJob, type PlaybackProgress } from "./lib/stroke-player";
import { AUTOSAVE_MS, shouldAutosave } from "./lib/autosave";
import { planReload } from "./lib/reload-guard";
import { dirtySceneKey, sanitizeLoadedAppState, serializeScene } from "./lib/scene-serialize";
import { applyThemeToDocument, resolveExcalidrawTheme, toggleCanvasTheme, type ResolvedTheme } from "./lib/theme";
import { blobToBase64, installExportDownloadHook } from "./offline-export-download-hook";
import {
  autosaveScene,
  closeWindow,
  confirmUnsaved,
  connectBridge,
  listRecent,
  log,
  onAssetChanged,
  onControlCommand,
  onFileChanged,
  onThemeChanged,
  pickExport,
  pickOpen,
  pickSave,
  readLibrary,
  readScene,
  ready,
  removeRecent,
  reportDrawEvent,
  beginUntitled,
  setDocumentPath,
  setWindowTitle,
  writeExport,
  writeLibrary,
  writeScene,
} from "./bridge/exoff-bridge";

type AppMode = "start" | "canvas";
type SyncStatus = "Synced" | "Reloading" | "Conflict" | "Parse error";

const fallbackTheme: ResolvedTheme = {
  mode: "dark",
  excalidrawTheme: "dark",
  background: "#1a1b26",
  dark_background: "#13141c",
  darker_background: "#0e0e14",
  foreground: "#a9b1d6",
  accent: "#7aa2f7",
  selection: "#292e42",
  muted: "#414868",
};

function basename(path: string): string {
  return path.split("/").pop() || path;
}

export default function App() {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const pathRef = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  const sceneRef = useRef({ elements: [] as ExcalidrawElement[], appState: {} as Record<string, unknown>, files: {} as BinaryFiles });
  const autosaveTimer = useRef<number | null>(null);
  const dialogOpenRef = useRef(false);
  const reloadingRef = useRef(false);
  const conflictOpenRef = useRef(false);
  const conflictPausedRef = useRef(false);
  const viewportRef = useRef<{ scrollX: number; scrollY: number; zoom: AppState["zoom"] } | null>(null);
  const modeRef = useRef<AppMode>("start");
  const justMountedRef = useRef(false);

  const [mode, setMode] = useState<AppMode>("start");
  const updateMode = useCallback((next: AppMode) => {
    modeRef.current = next;
    setMode(next);
  }, []);
  const [recent, setRecent] = useState<{ path: string; label: string }[]>([]);
  const [status, setStatus] = useState("");
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("Synced");
  const [dirty, setDirty] = useState(false);
  const [pathLabel, setPathLabel] = useState("Untitled");
  const [conflictOpen, setConflictOpen] = useState(false);
  const [theme, setTheme] = useState<ResolvedTheme>(fallbackTheme);
  const [canvasThemeOverride, setCanvasThemeOverride] = useState<"dark" | "light" | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [docKey, setDocKey] = useState(0);
  const [drawProgress, setDrawProgress] = useState<PlaybackProgress>({
    active: false,
    completedStrokes: 0,
    totalStrokes: 0,
    currentStrokeIndex: -1,
  });
  const playerRef = useRef<LiveStrokePlayer | null>(null);
  const activeThemeRef = useRef<"dark" | "light">("dark");
  const savedSceneKeyRef = useRef("");
  const [initialData, setInitialData] = useState<{ elements: ExcalidrawElement[]; appState: Partial<AppState>; files: BinaryFiles; libraryItems?: LibraryItems; scrollToContent?: boolean }>({
    elements: [],
    appState: { currentItemFontFamily: 1 },
    files: {},
  });

  const refreshRecent = useCallback(async () => {
    const data = await listRecent();
    setRecent(data.paths.map((path) => ({ path, label: basename(path) })));
  }, []);

  const markDirty = (next: boolean) => {
    dirtyRef.current = next;
    setDirty(next);
  };

  const clearAutosaveTimer = useCallback(() => {
    if (autosaveTimer.current !== null) {
      window.clearTimeout(autosaveTimer.current);
      autosaveTimer.current = null;
    }
  }, []);

  const scheduleAutosave = useCallback(() => {
    if (autosaveTimer.current !== null) window.clearTimeout(autosaveTimer.current);
    autosaveTimer.current = window.setTimeout(async () => {
      if (!shouldAutosave({
        path: pathRef.current,
        dirty: dirtyRef.current,
        dialogOpen: dialogOpenRef.current,
        reloading: reloadingRef.current,
        conflictOpen: conflictOpenRef.current,
        conflictPaused: conflictPausedRef.current,
      })) return;
      const path = pathRef.current;
      if (!path) return;
      const result = await autosaveScene(path, serializeScene(sceneRef.current));
      if (result.conflict) {
        conflictOpenRef.current = true;
        setConflictOpen(true);
        setSyncStatus("Conflict");
        return;
      }
      if (!result.ok) {
        setStatus(`Autosave failed: ${result.error ?? "unknown error"}`);
        return;
      }
      savedSceneKeyRef.current = dirtySceneKey(sceneRef.current);
      markDirty(false);
      setSyncStatus("Synced");
      setStatus("Autosaved");
    }, AUTOSAVE_MS);
  }, []);

  const mountScene = useCallback((doc: { path: string; elements: ExcalidrawElement[]; appState: Partial<AppState>; files: BinaryFiles }, scrollToContent: boolean) => {
    clearAutosaveTimer();
    const cleanAppState = sanitizeLoadedAppState(doc.appState as Record<string, unknown>) as Partial<AppState>;
    const mountedAppState: Partial<AppState> =
      !scrollToContent && viewportRef.current
        ? { ...cleanAppState, ...viewportRef.current }
        : cleanAppState;
    pathRef.current = doc.path;
    sceneRef.current = { elements: doc.elements, appState: mountedAppState as Record<string, unknown>, files: doc.files };
    savedSceneKeyRef.current = dirtySceneKey(sceneRef.current);
    justMountedRef.current = true;
    markDirty(false);
    setInitialData((current) => ({ elements: doc.elements, appState: mountedAppState, files: doc.files, libraryItems: current.libraryItems, scrollToContent }));
    setDocKey((key) => key + 1);
    updateMode("canvas");
    setPathLabel(basename(doc.path));
    void setWindowTitle(`Excalidraw Offline — ${doc.path}`);
  }, [clearAutosaveTimer, updateMode]);

  const openPath = useCallback(async (path: string, initial: boolean) => {
    try {
      const doc = await readScene(path) as unknown as { path: string; elements: ExcalidrawElement[]; appState: Partial<AppState>; files: BinaryFiles; warnings?: string[] };
      mountScene(doc, initial);
      if (doc.warnings?.length) setStatus(doc.warnings.join("; "));
      await refreshRecent();
    } catch (error) {
      setSyncStatus("Parse error");
      setStatus(String(error));
      if (initial) {
        updateMode("start");
        pathRef.current = null;
      }
    }
  }, [mountScene, refreshRecent, updateMode]);

  const reloadFromDisk = useCallback(async (preserveViewport: boolean) => {
    const path = pathRef.current;
    if (!path) return;
    clearAutosaveTimer();
    reloadingRef.current = true;
    setSyncStatus("Reloading");
    if (preserveViewport && apiRef.current) {
      const appState = apiRef.current.getAppState();
      viewportRef.current = { scrollX: appState.scrollX, scrollY: appState.scrollY, zoom: appState.zoom };
    }
    try {
      const doc = await readScene(path) as unknown as { path: string; elements: ExcalidrawElement[]; appState: Partial<AppState>; files: BinaryFiles };
      mountScene(doc, false);
      setSyncStatus("Synced");
      conflictOpenRef.current = false;
      conflictPausedRef.current = false;
      setConflictOpen(false);
      void log("info", `reloaded ${path} (${doc.elements.length} elements)`);
    } catch (error) {
      setSyncStatus("Parse error");
      setStatus(String(error));
    } finally {
      reloadingRef.current = false;
    }
  }, [clearAutosaveTimer, mountScene]);

  const requestReload = useCallback(async () => {
    const plan = planReload({ mode: modeRef.current, path: pathRef.current, dirty: dirtyRef.current });
    if (plan.kind === "noop") return;
    if (plan.kind === "prompt_conflict") {
      conflictOpenRef.current = true;
      setConflictOpen(true);
      setSyncStatus("Conflict");
      return;
    }
    await reloadFromDisk(true);
  }, [reloadFromDisk]);

  const saveCurrent = useCallback(async (forcePicker: boolean) => {
    let path = pathRef.current;
    if (!path || forcePicker) {
      dialogOpenRef.current = true;
      const picked = await pickSave(path ?? `${basename("drawing.excalidraw")}`);
      dialogOpenRef.current = false;
      if (picked.cancelled || typeof picked.path !== "string") return false;
      path = picked.path;
    }
    const result = await writeScene(path, serializeScene(sceneRef.current));
    if (!result.ok) {
      setStatus(`Save failed: ${String(result.error ?? "unknown error")}`);
      return false;
    }
    pathRef.current = path;
    savedSceneKeyRef.current = dirtySceneKey(sceneRef.current);
    markDirty(false);
    conflictPausedRef.current = false;
    setPathLabel(basename(path));
    await refreshRecent();
    setStatus(`Saved ${path}`);
    return true;
  }, [refreshRecent]);

  const unsavedGate = useCallback(async () => {
    if (!dirtyRef.current) return true;
    if (pathRef.current) return saveCurrent(false);
    dialogOpenRef.current = true;
    const choice = await confirmUnsaved("Untitled");
    dialogOpenRef.current = false;
    if (choice.choice === "cancel") return false;
    if (choice.choice === "discard") return true;
    return saveCurrent(true);
  }, [saveCurrent]);

  useEffect(() => {
    void (async () => {
      await connectBridge();
      applyThemeToDocument(fallbackTheme);
      onThemeChanged((themeJson) => {
        const next = JSON.parse(themeJson) as ResolvedTheme;
        setTheme(next);
        applyThemeToDocument(next);
      });
      onFileChanged(() => {
        if (!dirtyRef.current) void reloadFromDisk(true);
        else {
          conflictOpenRef.current = true;
          setConflictOpen(true);
          setSyncStatus("Conflict");
        }
      });
      onAssetChanged(() => {
        if (pathRef.current) void reloadFromDisk(true);
      });
      onControlCommand((payloadJson) => {
        const command = JSON.parse(payloadJson) as {
          cmd: string;
          path?: string;
          untitled?: boolean;
          requestId?: string;
          strokes?: DrawStrokesJob["strokes"];
          mode?: DrawStrokesJob["mode"];
          durationMs?: number;
          pauseMs?: number;
          fitToContent?: boolean;
        };
        if (command.cmd === "draw-strokes") {
          if (modeRef.current !== "canvas" || !apiRef.current || !playerRef.current) {
            void reportDrawEvent({
              event: "draw-error",
              ...(command.requestId ? { requestId: command.requestId } : {}),
              error: "no open canvas in this window",
            });
            return;
          }
          const strokes = command.strokes ?? [];
          void reportDrawEvent({
            event: "draw-started",
            ...(command.requestId ? { requestId: command.requestId } : {}),
            strokeCount: strokes.length,
          });
          playerRef.current.start({
            requestId: command.requestId,
            strokes,
            mode: command.mode,
            durationMs: command.durationMs,
            pauseMs: command.pauseMs,
            fitToContent: command.fitToContent,
          });
          return;
        }
        if (command.cmd === "cancel-draw") {
          playerRef.current?.cancel();
          return;
        }
        if (command.cmd === "canvas-status" || command.cmd === "snapshot") {
          const requestId = command.requestId;
          const canvasOpen = modeRef.current === "canvas" && !!apiRef.current;
          const elements = canvasOpen ? apiRef.current!.getSceneElements() : [];
          if (command.cmd === "canvas-status") {
            void reportDrawEvent({
              event: "canvas-status",
              requestId,
              canvasOpen,
              elementCount: elements.length,
              drawing: playerRef.current?.isActive() ?? false,
              path: pathRef.current,
            });
            return;
          }
          const format = (command as { format?: string }).format === "json" ? "json" : "png";
          if (!canvasOpen) {
            void reportDrawEvent({ event: "snapshot-error", requestId, error: "no open canvas in this window" });
            return;
          }
          const api = apiRef.current!;
          void (async () => {
            try {
              if (format === "json") {
                const scene = serializeScene({
                  elements: api.getSceneElementsIncludingDeleted(),
                  appState: api.getAppState(),
                  files: api.getFiles(),
                });
                if (scene.length > 16 * 1024 * 1024) throw new Error("scene snapshot exceeds 16 MiB");
                void reportDrawEvent({
                  event: "snapshot",
                  requestId,
                  format,
                  elementCount: elements.length,
                  drawing: playerRef.current?.isActive() ?? false,
                  scene,
                });
                return;
              }
              const blob = await exportScene({
                type: "png",
                data: {
                  elements,
                  appState: api.getAppState(),
                  files: api.getFiles(),
                },
                config: {
                  theme: activeThemeRef.current,
                  maxWidthOrHeight: 1600,
                },
              });
              const data = await blobToBase64(blob as Blob);
              if (data.length > 16 * 1024 * 1024) throw new Error("PNG snapshot exceeds 16 MiB");
              void reportDrawEvent({
                event: "snapshot",
                requestId,
                format,
                elementCount: elements.length,
                drawing: playerRef.current?.isActive() ?? false,
                data,
              });
            } catch (err) {
              void reportDrawEvent({
                event: "snapshot-error",
                requestId,
                error: err instanceof Error ? err.message : String(err),
              });
            }
          })();
          return;
        }
        if (command.cmd === "reload") {
          playerRef.current?.cancel();
          void requestReload();
        }
        if (command.cmd === "open" && command.path) {
          playerRef.current?.cancel();
          void openPath(command.path, true);
        }
        if (command.cmd === "open" && !command.path && command.untitled) {
          playerRef.current?.cancel();
          pathRef.current = null;
          markDirty(false);
          updateMode("canvas");
          setPathLabel("Untitled");
          void beginUntitled();
        } else if (command.cmd === "open" && !command.path) {
          playerRef.current?.cancel();
          pathRef.current = null;
          markDirty(false);
          updateMode("start");
          void setDocumentPath("");
          void refreshRecent();
        }
      });
      await refreshRecent();
      const library = await readLibrary();
      const parsedLibrary = JSON.parse(library.libraryJson) as { libraryItems?: LibraryItems };
      setInitialData((current) => ({ ...current, libraryItems: parsedLibrary.libraryItems ?? [] }));
      const launch = window.__EXOFF_LAUNCH__;
      if (launch?.file) await openPath(launch.file, true);
      else if (launch?.isNew) {
        updateMode("canvas");
        pathRef.current = null;
        setPathLabel("Untitled");
        void setWindowTitle("Excalidraw Offline — Untitled");
      }
      await ready();
    })();
  }, [openPath, refreshRecent, reloadFromDisk, requestReload, updateMode]);

  const activeTheme = resolveExcalidrawTheme(theme, canvasThemeOverride);
  activeThemeRef.current = activeTheme;

  const cancelLiveDraw = useCallback(() => {
    playerRef.current?.cancel();
  }, []);

  useEffect(() => {
    const player = new LiveStrokePlayer({
      getElements: () => apiRef.current?.getSceneElements() ?? [],
      updateElements: (elements, capture) => {
        apiRef.current?.updateScene({
          elements,
          captureUpdate:
            capture === "IMMEDIATELY" ? CaptureUpdateAction.IMMEDIATELY : CaptureUpdateAction.NEVER,
        });
      },
      fitBounds: (bounds) => {
        apiRef.current?.setViewport({
          target: bounds,
          fit: "scale-down",
          animation: { duration: 250 },
        });
      },
      // Excalidraw stores light-theme ink and inverts it for dark mode, so the default is always #1e1e1e.
      defaultStrokeColor: () => "#1e1e1e",
      onProgress: (progress) => setDrawProgress(progress),
      onFinished: (result) => {
        void reportDrawEvent({ event: "draw-finished", ...result });
      },
      onCancelled: (result) => {
        void reportDrawEvent({ event: "draw-cancelled", ...result });
      },
    });
    playerRef.current = player;
    return () => {
      player.cancel();
      playerRef.current = null;
    };
  }, []);

  const toggleTheme = useCallback(() => {
    setCanvasThemeOverride((current) => toggleCanvasTheme(theme, current));
  }, [theme]);

  const runNew = useCallback(() => {
    playerRef.current?.cancel();
    void unsavedGate().then((ok) => {
      if (!ok) return;
      pathRef.current = null;
      markDirty(false);
      updateMode("canvas");
      setPathLabel("Untitled");
      void beginUntitled();
    });
  }, [unsavedGate]);

  const runOpen = useCallback(() => {
    void unsavedGate().then(async (ok) => {
      if (!ok) return;
      dialogOpenRef.current = true;
      const picked = await pickOpen();
      dialogOpenRef.current = false;
      if (typeof picked.path === "string") await openPath(picked.path, true);
    });
  }, [openPath, unsavedGate]);

  const runBackToStart = useCallback(() => {
    playerRef.current?.cancel();
    void unsavedGate().then((ok) => {
      if (!ok) return;
      pathRef.current = null;
      markDirty(false);
      updateMode("start");
      void setDocumentPath("");
      void refreshRecent();
    });
  }, [refreshRecent, unsavedGate]);

  const runCloseWindow = useCallback(() => {
    playerRef.current?.cancel();
    void unsavedGate().then((ok) => {
      if (ok) void closeWindow();
    });
  }, [unsavedGate]);

  const commands = useMemo<CommandAction[]>(() => {
    const base: CommandAction[] = [
      {
        id: "toggle-theme",
        label: activeTheme === "dark" ? "Switch Canvas to Light Theme" : "Switch Canvas to Dark Theme",
        shortcut: "Ctrl+T",
        keywords: ["theme", "dark", "light", "mode", "color"],
        run: toggleTheme,
      },
      { id: "new", label: "New Canvas", shortcut: "Ctrl+N", keywords: ["create", "blank"], run: runNew },
      { id: "open", label: "Open File…", shortcut: "Ctrl+O", keywords: ["load", "file"], run: runOpen },
    ];
    if (mode === "canvas") {
      base.push(
        { id: "reload", label: "Reload from Disk", shortcut: "Ctrl+R", keywords: ["refresh", "sync"], run: () => { if (modeRef.current === "canvas" && pathRef.current) void reloadFromDisk(true); } },
        { id: "save", label: "Save", shortcut: "Ctrl+S", keywords: ["write"], run: () => void saveCurrent(false) },
        { id: "save-as", label: "Save As…", shortcut: "Ctrl+Shift+S", keywords: ["copy", "rename"], run: () => void saveCurrent(true) },
        {
          id: "export",
          label: "Export Image…",
          shortcut: "Ctrl+Shift+E",
          keywords: ["png", "svg"],
          run: () => apiRef.current?.updateScene({ appState: { openDialog: { name: "imageExport" } } }),
        },
        { id: "start", label: "Back to Start Screen", shortcut: "Ctrl+W", keywords: ["home", "recent"], run: runBackToStart },
      );
    }
    base.push(
      { id: "skills", label: "Skills — Install excalidraw-sketching", shortcut: "", keywords: ["agent", "claude", "codex", "cursor", "skill", "install"], run: () => setSkillsOpen(true) },
      { id: "info", label: "Info — About & Runtime", shortcut: "", keywords: ["about", "version", "assets", "runtime", "help"], run: () => setInfoOpen(true) },
      { id: "quit", label: "Close Window", shortcut: "Ctrl+Q", keywords: ["exit", "quit"], run: runCloseWindow },
    );
    return base;
  }, [activeTheme, mode, reloadFromDisk, runBackToStart, runCloseWindow, runNew, runOpen, saveCurrent, toggleTheme]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && playerRef.current?.isActive()) {
        event.preventDefault();
        event.stopPropagation();
        playerRef.current.cancel();
        return;
      }
      if (!event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "k" && !event.shiftKey) { event.preventDefault(); setPaletteOpen((open) => !open); return; }
      if (key === "t" && !event.shiftKey) { event.preventDefault(); toggleTheme(); return; }
      if (key === "n") { event.preventDefault(); runNew(); }
      if (key === "o") { event.preventDefault(); runOpen(); }
      if (key === "s" && event.shiftKey) { event.preventDefault(); void saveCurrent(true); }
      else if (key === "s") { event.preventDefault(); void saveCurrent(false); }
      if (key === "r") { event.preventDefault(); if (modeRef.current === "canvas" && pathRef.current) void reloadFromDisk(true); }
      if (key === "w") { event.preventDefault(); runBackToStart(); }
      if (key === "q") { event.preventDefault(); runCloseWindow(); }
      if (key === "e" && event.shiftKey) { event.preventDefault(); apiRef.current?.updateScene({ appState: { openDialog: { name: "imageExport" } } }); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [reloadFromDisk, runBackToStart, runCloseWindow, runNew, runOpen, saveCurrent, toggleTheme]);

  useEffect(() => {
    installExportDownloadHook({
      saveExportBlob: async ({ filename, blob }) => {
        dialogOpenRef.current = true;
        const format = filename.toLowerCase().endsWith(".svg") ? "svg" : "png";
        const picked = await pickExport(filename, format);
        if (picked.cancelled || typeof picked.path !== "string") {
          dialogOpenRef.current = false;
          return { ok: false, cancelled: true };
        }
        await writeExport(picked.path, await blobToBase64(blob), format);
        dialogOpenRef.current = false;
        return { ok: true, path: picked.path };
      },
      onSaved: (path) => setStatus(`Exported ${path}`),
      onError: (message) => setStatus(`Export failed: ${message}`),
    });
  }, []);

  if (mode === "start") {
    return (
      <>
        <CommandPalette open={paletteOpen} commands={commands} onClose={() => setPaletteOpen(false)} />
      <SkillsModal open={skillsOpen} onClose={() => setSkillsOpen(false)} />
      <InfoModal open={infoOpen} onClose={() => setInfoOpen(false)} />
      <LiveDrawBanner progress={drawProgress} onStop={cancelLiveDraw} />
        <StartScreen
        recent={recent}
        status={status}
        onNew={() => { updateMode("canvas"); pathRef.current = null; setPathLabel("Untitled"); void beginUntitled(); }}
        onOpen={() => { void pickOpen().then((picked) => { if (typeof picked.path === "string") void openPath(picked.path, true); }); }}
        onOpenRecent={(path) => {
          void openPath(path, true).then(async () => {
            if (pathRef.current !== path) {
              await removeRecent(path);
              setStatus(`Missing file removed from recent: ${path}`);
              await refreshRecent();
            }
          });
        }}
      />
      </>
    );
  }

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
      <Header
        filename={pathLabel}
        dirty={dirty}
        syncStatus={syncStatus}
        onOpenPalette={() => setPaletteOpen(true)}
      />
      <CommandPalette open={paletteOpen} commands={commands} onClose={() => setPaletteOpen(false)} />
      <SkillsModal open={skillsOpen} onClose={() => setSkillsOpen(false)} />
      <InfoModal open={infoOpen} onClose={() => setInfoOpen(false)} />
      {conflictOpen ? (
        <ConflictPrompt
          onReloadDiscard={() => void reloadFromDisk(true)}
          onKeepMine={() => void saveCurrent(false).then(() => { setConflictOpen(false); conflictOpenRef.current = false; })}
          onCancel={() => { setConflictOpen(false); conflictOpenRef.current = false; conflictPausedRef.current = true; setSyncStatus("Conflict"); }}
        />
      ) : null}
      {syncStatus === "Parse error" ? <div style={{ padding: 8, background: "var(--excalidraw-surface)" }}>{status}</div> : null}
      <div style={{ flex: 1 }}>
        <Excalidraw
          key={docKey}
          onExcalidrawAPI={(api) => { apiRef.current = api; }}
          initialData={initialData}
          theme={activeTheme}
          onChange={(elements, appState, files) => {
            if (reloadingRef.current) return;
            const next = { elements: [...elements], appState: appState as unknown as Record<string, unknown>, files };
            sceneRef.current = next;
            const key = dirtySceneKey(next);
            if (justMountedRef.current) {
              justMountedRef.current = false;
              savedSceneKeyRef.current = key;
              markDirty(false);
              return;
            }
            if (key === savedSceneKeyRef.current) {
              markDirty(false);
              return;
            }
            markDirty(true);
            setPathLabel(pathRef.current ? basename(pathRef.current) : "Untitled");
            scheduleAutosave();
          }}
          onLibraryChange={(items) => { void writeLibrary(JSON.stringify({ type: "excalidrawlib", version: 2, libraryItems: items })); }}
        />
      </div>
    </div>
  );
}
