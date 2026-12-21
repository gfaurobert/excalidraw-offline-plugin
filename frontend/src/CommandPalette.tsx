import { useEffect, useMemo, useRef, useState } from "react";
import { filterCommands, type PaletteCommand } from "./lib/commands";

export interface CommandAction extends PaletteCommand {
  run: () => void;
}

export interface CommandPaletteProps {
  open: boolean;
  commands: CommandAction[];
  onClose: () => void;
}

export function CommandPalette(props: CommandPaletteProps) {
  const { open, commands, onClose } = props;
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => filterCommands(commands, query), [commands, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => {
    setSelectedIndex((idx) => (filtered.length === 0 ? 0 : Math.min(idx, filtered.length - 1)));
  }, [filtered.length]);

  if (!open) return null;

  const execute = (cmd: CommandAction | undefined) => {
    if (!cmd) return;
    onClose();
    cmd.run();
  };

  return (
    <div
      className="exoff-palette-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="exoff-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command Palette"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            setSelectedIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setSelectedIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            execute(filtered[selectedIndex]);
          }
        }}
      >
        <input
          ref={inputRef}
          className="exoff-palette-input"
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelectedIndex(0);
          }}
          placeholder="Type a command or shortcut…"
          aria-label="Filter commands"
        />
        <ul className="exoff-palette-list" role="listbox">
          {filtered.length === 0 ? (
            <li className="exoff-palette-empty">No matching commands</li>
          ) : (
            filtered.map((cmd, idx) => (
              <li
                key={cmd.id}
                role="option"
                aria-selected={idx === selectedIndex}
                className={idx === selectedIndex ? "exoff-palette-item selected" : "exoff-palette-item"}
                onMouseEnter={() => setSelectedIndex(idx)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  execute(cmd);
                }}
              >
                <span>{cmd.label}</span>
                {cmd.shortcut ? <kbd className="exoff-kbd">{cmd.shortcut}</kbd> : null}
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
