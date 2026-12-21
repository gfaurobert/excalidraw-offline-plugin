import { describe, expect, it } from "vitest";
import { filterCommands, type PaletteCommand } from "./commands";

const sample: PaletteCommand[] = [
  { id: "theme", label: "Switch to Light Theme", shortcut: "Ctrl+T", keywords: ["dark", "mode", "color"] },
  { id: "reload", label: "Reload from Disk", shortcut: "Ctrl+R", keywords: ["refresh", "sync"] },
  { id: "save", label: "Save", shortcut: "Ctrl+S", keywords: ["write"] },
];

describe("filterCommands", () => {
  it("returns all commands on empty query", () => {
    expect(filterCommands(sample, "")).toHaveLength(3);
    expect(filterCommands(sample, "   ")).toHaveLength(3);
  });

  it("matches by label, keyword, or shortcut", () => {
    expect(filterCommands(sample, "dark").map((c) => c.id)).toEqual(["theme"]);
    expect(filterCommands(sample, "ctrl+r").map((c) => c.id)).toEqual(["reload"]);
    expect(filterCommands(sample, "light theme").map((c) => c.id)).toEqual(["theme"]);
  });

  it("returns empty array when nothing matches", () => {
    expect(filterCommands(sample, "nonexistent")).toEqual([]);
  });
});
