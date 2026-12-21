export interface HeaderProps {
  filename: string;
  dirty: boolean;
  syncStatus: "Synced" | "Reloading" | "Conflict" | "Parse error";
  preview: "dark" | "light" | null;
  onReload: () => void;
  onTogglePreview: () => void;
}

export function Header(props: HeaderProps) {
  return (
    <header style={{ height: 36, display: "flex", alignItems: "center", gap: 12, padding: "0 12px", background: "var(--excalidraw-header)", color: "var(--excalidraw-text)" }}>
      <span>{props.filename}{props.dirty ? " *" : ""}</span>
      <span style={{ color: "var(--excalidraw-muted)" }}>{props.syncStatus}</span>
      <button type="button" onClick={props.onReload}>Reload</button>
      <button type="button" onClick={props.onTogglePreview}>
        {props.preview ? `Preview ${props.preview}` : "Preview theme"}
      </button>
    </header>
  );
}
