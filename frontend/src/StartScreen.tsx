import type { CSSProperties } from "react";

export interface StartScreenProps {
  recent: { path: string; label: string }[];
  status?: string;
  onNew: () => void;
  onOpen: () => void;
  onOpenRecent: (path: string) => void;
}

export function StartScreen(props: StartScreenProps) {
  return (
    <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--excalidraw-backdrop)" }}>
      <div style={{ display: "flex", flexDirection: "column", width: 280, gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16 }}>
          <img src="./icon.png" alt="" width={28} height={28} style={{ borderRadius: 6 }} />
          <strong style={{ fontSize: "1.35rem" }}>Excalidraw Offline</strong>
        </div>
        <button type="button" onClick={props.onNew} style={rowStyle}>New <span>Ctrl+N</span></button>
        <button type="button" onClick={props.onOpen} style={rowStyle}>Open <span>Ctrl+O</span></button>
        {props.status ? <div style={{ color: "var(--excalidraw-muted)", fontSize: "0.85rem" }}>{props.status}</div> : null}
        <div style={{ color: "var(--excalidraw-muted)", marginTop: 12 }}>Recent</div>
        {props.recent.length === 0 ? <div style={{ color: "var(--excalidraw-muted)" }}>No recent files</div> : null}
        {props.recent.map((item) => (
          <button key={item.path} type="button" onClick={() => props.onOpenRecent(item.path)} style={{ ...rowStyle, background: "transparent" }}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const rowStyle: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  border: "none",
  background: "transparent",
  color: "var(--excalidraw-text)",
  cursor: "pointer",
  padding: "0.45rem 0",
  fontSize: "1rem",
  fontFamily: "inherit",
};
