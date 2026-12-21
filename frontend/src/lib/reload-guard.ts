export type ReloadPlan =
  | { kind: "noop" }
  | { kind: "reload" }
  | { kind: "prompt_conflict" };

export function planReload(input: {
  mode: "start" | "canvas";
  path: string | null;
  dirty: boolean;
}): ReloadPlan {
  if (input.mode !== "canvas") return { kind: "noop" };
  if (!input.path?.trim()) return { kind: "noop" };
  if (!input.dirty) return { kind: "reload" };
  return { kind: "prompt_conflict" };
}
