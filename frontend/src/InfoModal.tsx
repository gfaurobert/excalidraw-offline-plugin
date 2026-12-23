import { useEffect, useState } from "react";
import { appInfo, type AppInfoResult } from "./bridge/exoff-bridge";

export interface InfoModalProps {
  open: boolean;
  onClose: () => void;
}

export function InfoModal({ open, onClose }: InfoModalProps) {
  const [info, setInfo] = useState<AppInfoResult | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void appInfo()
      .then((res) => { if (active) setInfo(res); })
      .catch(() => { if (active) setInfo(null); });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      active = false;
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="exoff-palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="exoff-modal" role="dialog" aria-modal="true" aria-label="Info — Excalidraw Offline">
        <div className="exoff-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <img src="./icon.png" alt="" width={24} height={24} style={{ borderRadius: 5 }} />
            <strong>Excalidraw Offline</strong>
          </div>
          <button type="button" className="exoff-modal-close" onClick={onClose}>Esc</button>
        </div>
        <div className="exoff-modal-body">
          <div className="exoff-info-grid">
            <span className="exoff-info-label">Plugin</span>
            <span>gfaurobert.excalidraw-offline v{info?.pluginVersion ?? "0.1.0"}</span>
            <span className="exoff-info-label">Excalidraw</span>
            <span>@excalidraw/excalidraw {info?.excalidrawVersion ?? "0.18.0-6917251"}</span>
            <span className="exoff-info-label">Runtime</span>
            <span>{info?.runtime ?? "Qt6 WebEngine + Omarchy QuickShell"} (Qt {info?.qtVersion ?? "6"})</span>
            <span className="exoff-info-label">Config</span>
            <span className="exoff-mono-wrap">{info?.configDir ?? "~/.config/gfaurobert.excalidraw-offline"}</span>
          </div>
          <div className="exoff-info-tip">
            <strong>Assets &amp; Live Reload</strong>
            <p>
              Images are stored in an <code>assets/</code> folder next to each <code>.excalidraw</code> file.
              External edits on disk (including agent CLI edits) reload automatically when clean, or prompt if you have unsaved changes.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
