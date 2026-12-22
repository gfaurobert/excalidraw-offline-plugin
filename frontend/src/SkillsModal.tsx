import { useEffect, useState } from "react";
import { appInfo, installSkill, pickFolder } from "./bridge/exoff-bridge";

export interface SkillsModalProps {
  open: boolean;
  onClose: () => void;
}

type Scope = "global" | "project" | "custom";

const AGENT_TARGETS = [
  { id: "grokbuild", label: "Grok Build", subdir: ".cursor/skills/excalidraw-sketching", defaultOn: true },
  { id: "grok", label: "Grok", subdir: ".grok/skills/excalidraw-sketching", defaultOn: true },
  { id: "agents", label: ".agents/skills (Codex, Copilot, Gemini, OpenCode)", subdir: ".agents/skills/excalidraw-sketching", defaultOn: true },
  { id: "claude", label: "Claude Code", subdir: ".claude/skills/excalidraw-sketching", defaultOn: true },
  { id: "kiro", label: "Kiro", subdir: ".kiro/skills/excalidraw-sketching", defaultOn: false },
  { id: "cline", label: "Cline", subdir: ".cline/skills/excalidraw-sketching", defaultOn: false },
] as const;

export function SkillsModal({ open, onClose }: SkillsModalProps) {
  const [scope, setScope] = useState<Scope>("global");
  const [homeDir, setHomeDir] = useState("~");
  const [projectRoot, setProjectRoot] = useState("");
  const [customDir, setCustomDir] = useState("");
  const [selected, setSelected] = useState<Record<string, boolean>>({
    grokbuild: true,
    grok: true,
    agents: true,
    claude: true,
    kiro: false,
    cline: false,
  });
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStatus("");
    let active = true;
    void appInfo()
      .then((res) => { if (active && res.homeDir) setHomeDir(res.homeDir); })
      .catch(() => {});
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

  const baseDir = scope === "global" ? homeDir : projectRoot;
  const targets =
    scope === "custom"
      ? (customDir ? [`${customDir.replace(/\/+$/, "")}/excalidraw-sketching`] : [])
      : AGENT_TARGETS.filter((t) => selected[t.id]).map((t) =>
          baseDir ? `${baseDir.replace(/\/+$/, "")}/${t.subdir}` : t.subdir
        );

  const handleBrowse = async () => {
    const picked = await pickFolder();
    if (!picked.cancelled && picked.path) {
      if (scope === "project") setProjectRoot(picked.path);
      else setCustomDir(picked.path);
    }
  };

  const handleInstall = async () => {
    if (targets.length === 0) {
      setStatus("Select at least one target or choose a folder first.");
      return;
    }
    if (scope === "project" && !projectRoot) {
      setStatus("Choose a project folder first.");
      return;
    }
    setBusy(true);
    setStatus("");
    try {
      const res = await installSkill(targets);
      setStatus(`Installed to ${res.installed.length} location${res.installed.length === 1 ? "" : "s"}.`);
    } catch (err) {
      setStatus(`Install failed: ${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="exoff-palette-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="exoff-modal" role="dialog" aria-modal="true" aria-label="Skills — Install excalidraw-sketching">
        <div className="exoff-modal-header">
          <strong>Install excalidraw-sketching skill</strong>
          <button type="button" className="exoff-modal-close" onClick={onClose}>Esc</button>
        </div>
        <div className="exoff-modal-body">
          <div className="exoff-scope-row">
            {(["global", "project", "custom"] as Scope[]).map((s) => (
              <button
                key={s}
                type="button"
                className={scope === s ? "exoff-pill active" : "exoff-pill"}
                onClick={() => setScope(s)}
              >
                {s === "global" ? "Global (~)" : s === "project" ? "Project" : "Custom"}
              </button>
            ))}
          </div>

          {scope !== "global" ? (
            <div className="exoff-folder-row">
              <span className="exoff-mono-wrap">
                {scope === "project" ? (projectRoot || "No project folder selected") : (customDir || "No custom folder selected")}
              </span>
              <button type="button" className="exoff-btn" onClick={() => void handleBrowse()}>Browse…</button>
            </div>
          ) : null}

          {scope !== "custom" ? (
            <div className="exoff-check-list">
              {AGENT_TARGETS.map((t) => (
                <label key={t.id} className="exoff-check-item">
                  <input
                    type="checkbox"
                    checked={Boolean(selected[t.id])}
                    onChange={(e) => setSelected((prev) => ({ ...prev, [t.id]: e.target.checked }))}
                  />
                  <span>{t.label}</span>
                </label>
              ))}
            </div>
          ) : null}

          <div className="exoff-modal-footer">
            <span className="exoff-status">{status || `${targets.length} target${targets.length === 1 ? "" : "s"}`}</span>
            <button type="button" className="exoff-btn primary" disabled={busy} onClick={() => void handleInstall()}>
              {busy ? "Installing…" : "Install Skill"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
