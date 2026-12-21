import { describe, expect, it } from "vitest";
import { cssVarsFromTheme, resolveExcalidrawTheme } from "./theme";

const theme = {
  mode: "dark" as const,
  excalidrawTheme: "dark" as const,
  background: "#1a1b26",
  dark_background: "#13141c",
  darker_background: "#0e0e14",
  foreground: "#a9b1d6",
  accent: "#7aa2f7",
  selection: "#292e42",
  muted: "#414868",
};

describe("theme mapping", () => {
  it("maps tokens to CSS custom properties", () => {
    expect(cssVarsFromTheme(theme)).toEqual({
      "--color-primary": "#7aa2f7",
      "--excalidraw-surface": "#13141c",
      "--excalidraw-canvas": "#1a1b26",
      "--excalidraw-text": "#a9b1d6",
      "--excalidraw-muted": "#414868",
      "--excalidraw-selection": "#292e42",
      "--excalidraw-header": "#13141c",
      "--excalidraw-backdrop": "#0e0e14",
      "--excalidraw-font": "monospace",
    });
    expect(cssVarsFromTheme({ ...theme, font_family: "JetBrainsMono Nerd Font" })["--excalidraw-font"]).toBe('"JetBrainsMono Nerd Font", monospace');
  });

  it("uses the preview override until a live theme push clears it", () => {
    expect(resolveExcalidrawTheme(theme, "light")).toBe("light");
    expect(resolveExcalidrawTheme(theme, null)).toBe("dark");
  });
});
