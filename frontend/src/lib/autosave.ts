export const AUTOSAVE_MS = 1500;

export function shouldAutosave(input: {
  path: string | null;
  dirty: boolean;
  dialogOpen: boolean;
  reloading: boolean;
  conflictOpen: boolean;
  conflictPaused: boolean;
}): boolean {
  if (!input.path || !input.dirty) return false;
  if (input.dialogOpen || input.reloading || input.conflictOpen || input.conflictPaused) return false;
  return true;
}
