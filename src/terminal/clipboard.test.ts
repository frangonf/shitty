import { afterEach, describe, expect, it, vi } from "vitest";

import { copyTextToClipboard } from "./clipboard";

function stubExecCommand(result: boolean): void {
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    value: vi.fn().mockReturnValue(result),
  });
}

describe("user-initiated clipboard copy", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, "execCommand");
  });

  it("uses the async clipboard when the WebView provides it", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    await copyTextToClipboard("git status\n");

    expect(writeText).toHaveBeenCalledWith("git status\n");
  });

  it("falls back to a hidden textarea when execCommand accepts the copy", async () => {
    vi.stubGlobal("navigator", {});
    stubExecCommand(true);

    await expect(copyTextToClipboard("hello")).resolves.toBeUndefined();
  });

  it("rejects when no clipboard path succeeds", async () => {
    vi.stubGlobal("navigator", {});
    stubExecCommand(false);

    await expect(copyTextToClipboard("hello")).rejects.toThrow(
      "clipboard copy was rejected",
    );
  });
});
