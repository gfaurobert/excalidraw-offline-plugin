export interface ResolvedTheme {
  mode: "dark" | "light";
  excalidrawTheme: "dark" | "light";
  background: string;
  dark_background: string;
  darker_background: string;
  foreground: string;
  accent: string;
  selection: string;
  muted: string;
  font_family?: string;
}

export function cssVarsFromTheme(theme: ResolvedTheme): Record<string, string> {
  const cleanFont = (theme.font_family ?? "").replace(/"/g, "").trim();
  return {
    "--color-primary": theme.accent,
    "--exoff-accent": theme.accent,
    "--excalidraw-surface": theme.dark_background,
    "--excalidraw-canvas": theme.background,
    "--excalidraw-text": theme.foreground,
    "--excalidraw-muted": theme.muted,
    "--excalidraw-selection": theme.selection,
    "--excalidraw-header": theme.dark_background,
    "--excalidraw-backdrop": theme.darker_background,
    "--excalidraw-font": cleanFont ? '"' + cleanFont + '", monospace' : "monospace",
  };
}

export function resolveExcalidrawTheme(
  theme: ResolvedTheme,
  override: "dark" | "light" | null,
): "dark" | "light" {
  if (override === "light" || override === "dark") return override;
  return theme.mode === "light" ? "light" : "dark";
}

export function toggleCanvasTheme(
  theme: ResolvedTheme,
  override: "dark" | "light" | null,
): "dark" | "light" {
  const effective = resolveExcalidrawTheme(theme, override);
  return effective === "dark" ? "light" : "dark";
}

export function applyThemeToDocument(theme: ResolvedTheme): void {
  const vars = cssVarsFromTheme(theme);
  for (const [key, value] of Object.entries(vars)) {
    document.documentElement.style.setProperty(key, value);
  }
  document.documentElement.style.colorScheme = theme.mode;
  document.documentElement.dataset.theme = theme.mode;
}
