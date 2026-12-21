export interface PaletteCommand {
  id: string;
  label: string;
  shortcut: string;
  keywords?: string[];
}

export function filterCommands<T extends PaletteCommand>(commands: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return commands;
  const terms = q.split(/\s+/);
  return commands.filter((cmd) => {
    const haystack = [cmd.label, cmd.shortcut, ...(cmd.keywords ?? [])].join(" ").toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}
