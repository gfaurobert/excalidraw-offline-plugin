import { describe, expect, it } from "vitest";
import { parseBridgeJson } from "./exoff-bridge";

describe("parseBridgeJson", () => {
  it("parses a successful slot payload", () => {
    expect(parseBridgeJson('{"ok":true,"path":"/tmp/a.excalidraw"}')).toEqual({
      ok: true,
      path: "/tmp/a.excalidraw",
    });
  });

  it("throws the host error string", () => {
    expect(() => parseBridgeJson('{"ok":false,"error":"corrupt"}')).toThrow("corrupt");
  });
});
