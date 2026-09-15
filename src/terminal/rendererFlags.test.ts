import { assert, describe, it } from "vitest";

import {
  getRendererFlag,
  RENDERER_FLAGS,
  type RendererFlagName,
} from "./rendererFlags";

function setFlag(name: RendererFlagName, value: string | null): void {
  const key = RENDERER_FLAGS[name].localStorageKey;
  if (value === null) {
    window.localStorage.removeItem(key);
  } else {
    window.localStorage.setItem(key, value);
  }
}

describe("renderer flags", () => {
  it("reads enabled flags from localStorage", () => {
    setFlag("debugPaint", "1");
    setFlag("showFps", null);
    window.history.pushState({}, "", "/");
    assert.equal(getRendererFlag("debugPaint"), true);
  });

  it("defaults to disabled", () => {
    setFlag("debugPaint", null);
    window.history.pushState({}, "", "/");
    assert.equal(getRendererFlag("debugPaint"), false);
  });

  it("accepts anything other than 1 as disabled", () => {
    setFlag("debugPaint", "0");
    window.history.pushState({}, "", "/");
    assert.equal(getRendererFlag("debugPaint"), false);
  });
});
