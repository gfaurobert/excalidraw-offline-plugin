export interface ConflictPromptProps {
  onReloadDiscard: () => void;
  onKeepMine: () => void;
  onCancel: () => void;
}

export function ConflictPrompt(props: ConflictPromptProps) {
  return (
    <div style={{ display: "flex", gap: 8, padding: 8, background: "var(--excalidraw-surface)", color: "var(--excalidraw-text)" }}>
      <span>The file changed on disk.</span>
      <button type="button" onClick={props.onReloadDiscard}>Reload & discard</button>
      <button type="button" onClick={props.onKeepMine}>Keep mine & save</button>
      <button type="button" onClick={props.onCancel}>Cancel</button>
    </div>
  );
}
