import { afterEach, describe, expect, it, vi } from "vitest";

import {
  TERMINAL_FONT_FACES,
  TERMINAL_FONT_FAMILY,
  TERMINAL_FONT_LOAD_TIMEOUT_MS,
  loadTerminalFontSize,
  saveTerminalFontSize,
  waitForTerminalFont,
} from "./terminalFont";

describe("terminal font", () => {
  afterEach(() => vi.useRealTimers());

  it("uses the default and keeps working if WebView storage is denied", () => {
    const denied = vi
      .spyOn(window, "localStorage", "get")
      .mockImplementation(() => {
        throw new Error("storage denied");
      });
    try {
      expect(loadTerminalFontSize()).toBe(16);
      expect(() => saveTerminalFontSize(20)).not.toThrow();
    } finally {
      denied.mockRestore();
    }
  });

  it("loads every CaskaydiaMono Nerd Font Mono face before terminal measurement", async () => {
    const requested: Array<{ font: string; text?: string }> = [];
    const fonts = {
      load: (font: string, text?: string): Promise<FontFace[]> => {
        requested.push(text === undefined ? { font } : { font, text });
        return Promise.resolve([]);
      },
    };

    const settledBeforeTimeout = await waitForTerminalFont(fonts);

    expect(settledBeforeTimeout).toBe(true);
    expect(TERMINAL_FONT_FAMILY).toContain('"CaskaydiaMono Nerd Font Mono"');
    expect(requested).toEqual(
      TERMINAL_FONT_FACES.map((font) => ({
        font,
        text: "M\ue0b0",
      })),
    );
  });

  it("falls back without blocking the terminal when a bundled face fails", async () => {
    const fonts = {
      load: (): Promise<FontFace[]> => {
        throw new Error("font unavailable");
      },
    };

    await expect(waitForTerminalFont(fonts)).resolves.toBe(true);
  });

  it("stops waiting when the WebView font loader stalls", async () => {
    vi.useFakeTimers();
    const fonts = {
      load: (): Promise<FontFace[]> => new Promise(() => {}),
    };
    const waiting = waitForTerminalFont(fonts);

    await vi.advanceTimersByTimeAsync(TERMINAL_FONT_LOAD_TIMEOUT_MS);

    await expect(waiting).resolves.toBe(false);
  });
});
