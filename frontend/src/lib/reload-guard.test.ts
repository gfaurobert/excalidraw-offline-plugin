import { describe, expect, it } from "vitest";
import { planReload } from "./reload-guard";

describe("planReload", () => {
  it("does nothing on the start screen", () => {
    expect(planReload({ mode: "start", path: null, dirty: false })).toEqual({ kind: "noop" });
  });

  it("reloads immediately when the canvas is clean", () => {
    expect(planReload({ mode: "canvas", path: "/tmp/a.excalidraw", dirty: false })).toEqual({ kind: "reload" });
  });

  it("asks for the conflict prompt when the canvas is dirty", () => {
    expect(planReload({ mode: "canvas", path: "/tmp/a.excalidraw", dirty: true })).toEqual({ kind: "prompt_conflict" });
  });
});
