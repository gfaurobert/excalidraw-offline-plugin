import { describe, expect, it } from "vitest";
import { cssVarsFromTheme, resolveExcalidrawTheme, toggleCanvasTheme } from "./theme";

const darkTheme = {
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

const lightTheme = {
  mode: "light" as const,
  excalidrawTheme: "light" as const,
  background: "#eff1f5",
  dark_background: "#e3e4e8",
  darker_background: "#d7d8dc",
  foreground: "#4c4f69",
  accent: "#1e66f5",
  selection: "#ccd0da",
  muted: "#acb0be",
};

describe("theme mapping", () => {
  it("maps tokens to CSS custom properties", () => {
    expect(cssVarsFromTheme(darkTheme)).toEqual({
      "--color-primary": "#7aa2f7",
      "--exoff-accent": "#7aa2f7",
      "--excalidraw-surface": "#13141c",
      "--excalidraw-canvas": "#1a1b26",
      "--excalidraw-text": "#a9b1d6",
      "--excalidraw-muted": "#414868",
      "--excalidraw-selection": "#292e42",
      "--excalidraw-header": "#13141c",
      "--excalidraw-backdrop": "#0e0e14",
      "--excalidraw-font": "monospace",
    });
    expect(cssVarsFromTheme({ ...darkTheme, font_family: "JetBrainsMono Nerd Font" })["--excalidraw-font"]).toBe('"JetBrainsMono Nerd Font", monospace');
  });

  it("follows Omarchy theme polarity by default when no canvas override is set", () => {
    expect(resolveExcalidrawTheme(darkTheme, null)).toBe("dark");
    expect(resolveExcalidrawTheme(lightTheme, null)).toBe("light");
  });

  it("keeps an explicit canvas override independent of Omarchy theme switches", () => {
    const override = toggleCanvasTheme(darkTheme, null);
    expect(override).toBe("light");
    expect(resolveExcalidrawTheme(darkTheme, override)).toBe("light");
    expect(resolveExcalidrawTheme(lightTheme, override)).toBe("light");
    const darkOverride = toggleCanvasTheme(lightTheme, override);
    expect(darkOverride).toBe("dark");
    expect(resolveExcalidrawTheme(lightTheme, darkOverride)).toBe("dark");
  });
});
