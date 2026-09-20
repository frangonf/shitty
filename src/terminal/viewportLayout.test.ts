import { describe, expect, it } from "vitest";

import { resolveTerminalViewport } from "./viewportLayout";

describe("terminal viewport layout", () => {
  it("uses the visual viewport exposed above the Android IME", () => {
    expect(
      resolveTerminalViewport({ height: 480.4, offsetTop: 12.2 }, 800),
    ).toEqual({ height: 480, top: 12 });
  });

  it("falls back to the browser window when visual viewport is unavailable", () => {
    expect(resolveTerminalViewport(null, 800)).toEqual({ height: 800, top: 0 });
  });
});
