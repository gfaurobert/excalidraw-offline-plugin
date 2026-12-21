import { describe, expect, it } from "vitest";
import { shouldAutosave } from "./autosave";

describe("shouldAutosave", () => {
  it("runs only for a dirty drawing that has a path", () => {
    expect(shouldAutosave({ path: "/tmp/a.excalidraw", dirty: true, dialogOpen: false, reloading: false, conflictOpen: false, conflictPaused: false })).toBe(true);
    expect(shouldAutosave({ path: null, dirty: true, dialogOpen: false, reloading: false, conflictOpen: false, conflictPaused: false })).toBe(false);
  });

  it("pauses while a dialog, reload, or unresolved conflict is active", () => {
    expect(shouldAutosave({ path: "/tmp/a.excalidraw", dirty: true, dialogOpen: true, reloading: false, conflictOpen: false, conflictPaused: false })).toBe(false);
    expect(shouldAutosave({ path: "/tmp/a.excalidraw", dirty: true, dialogOpen: false, reloading: true, conflictOpen: false, conflictPaused: false })).toBe(false);
    expect(shouldAutosave({ path: "/tmp/a.excalidraw", dirty: true, dialogOpen: false, reloading: false, conflictOpen: true, conflictPaused: false })).toBe(false);
    expect(shouldAutosave({ path: "/tmp/a.excalidraw", dirty: true, dialogOpen: false, reloading: false, conflictOpen: false, conflictPaused: true })).toBe(false);
  });
});
