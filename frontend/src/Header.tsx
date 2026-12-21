export interface HeaderProps {
  filename: string;
  dirty: boolean;
  syncStatus: "Synced" | "Reloading" | "Conflict" | "Parse error";
  onOpenPalette: () => void;
}

export function Header(props: HeaderProps) {
  return (
    <header className="exoff-header">
      <div className="exoff-header-left">
        <span className="exoff-filename">
          {props.filename}
          {props.dirty ? " *" : ""}
        </span>
        <span className="exoff-status">{props.syncStatus}</span>
      </div>
      <span
        className="exoff-kbd-hint"
        role="button"
        tabIndex={0}
        title="Command Palette & Shortcuts (Ctrl+K)"
        onClick={props.onOpenPalette}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            props.onOpenPalette();
          }
        }}
      >
        Ctrl+K
      </span>
    </header>
  );
}
