import { describe, expect, it } from "vitest";

import { DEFAULT_COLOR } from "./snapshot";
import { terminalPalette } from "./vtStyles";

function rgb(value: string): [number, number, number] {
  const channels = value.slice("rgb(".length, -1).split(", ").map(Number);
  return [channels[0] ?? 0, channels[1] ?? 0, channels[2] ?? 0];
}

function luminance([red, green, blue]: [number, number, number]): number {
  const linear = (value: number): number => {
    const channel = value / 255;
    return channel <= 0.03928
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

describe("terminalPalette", () => {
  it("passes snapshot colors through in the dark theme", () => {
    const palette = terminalPalette(0xffffff, 0x000000, "dark");
    expect(palette.foreground(DEFAULT_COLOR)).toBe("rgb(255, 255, 255)");
    expect(palette.background(DEFAULT_COLOR)).toBe("rgb(0, 0, 0)");
    expect(palette.foreground(0xff0000)).toBe("rgb(255, 0, 0)");
    expect(palette.dimOpacity).toBe(0.65);
  });

  it("keeps the e-ink treatment monochrome and steady", () => {
    const palette = terminalPalette(0xffffff, 0x000000, "eink");
    expect(palette.foreground(DEFAULT_COLOR)).toBe("rgb(17, 17, 17)");
    expect(palette.background(DEFAULT_COLOR)).toBe("rgb(255, 255, 255)");
    const green = rgb(palette.foreground(0x00ff00));
    expect(new Set(green).size).toBe(1);
    expect(palette.dimOpacity).toBe(1);
  });

  it("darkens colored text and lifts colored backgrounds in the light theme", () => {
    const palette = terminalPalette(0xffffff, 0x000000, "light");
    expect(palette.foreground(DEFAULT_COLOR)).toBe("rgb(31, 35, 40)");
    expect(palette.background(DEFAULT_COLOR)).toBe("rgb(255, 255, 255)");

    const yellow = rgb(palette.foreground(0xffff00));
    expect(luminance(yellow)).toBeLessThanOrEqual(0.15);
    expect(yellow[0]).toBeGreaterThan(yellow[2]);
    expect(yellow[1]).toBeGreaterThan(yellow[2]);

    const blueBackground = rgb(palette.background(0x000080));
    expect(luminance(blueBackground)).toBeGreaterThanOrEqual(0.79);
    expect(blueBackground[2]).toBeGreaterThan(blueBackground[0]);

    expect(palette.foreground(0x000080)).toBe("rgb(0, 0, 128)");
  });
});
