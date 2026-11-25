import type { CSSProperties } from "react";

import {
  DEFAULT_COLOR,
  FLAG_BOLD,
  FLAG_DIM,
  FLAG_ITALIC,
  FLAG_OVERLINE,
  FLAG_REVERSE,
  FLAG_STRIKE,
  FLAG_UNDERLINE,
  FLAG_UNDERLINE_CURLY,
  FLAG_UNDERLINE_DASHED,
  FLAG_UNDERLINE_DOTTED,
  FLAG_UNDERLINE_DOUBLE,
} from "./snapshot";

function cssColor(packed: number, fallback: number, alpha = 1): string {
  const value = packed === DEFAULT_COLOR ? fallback : packed;
  const channels = `${(value >>> 16) & 0xff}, ${(value >>> 8) & 0xff}, ${value & 0xff}`;
  return alpha === 1 ? `rgb(${channels})` : `rgba(${channels}, ${alpha})`;
}

function brightness(color: number): number {
  const red = (color >>> 16) & 0xff;
  const green = (color >>> 8) & 0xff;
  const blue = color & 0xff;
  return (red * 3 + green * 6 + blue) / 10;
}

export function terminalPalette(
  defaultFg: number,
  defaultBg: number,
  eInk: boolean,
) {
  return {
    foreground(color: number, alpha = 1): string {
      if (!eInk) return cssColor(color, defaultFg, alpha);
      const shade =
        color === DEFAULT_COLOR ? 17 : 17 + Math.floor(brightness(color) / 4);
      return cssColor(shade * 0x010101, defaultFg, alpha);
    },
    background(color: number, alpha = 1): string {
      if (!eInk) return cssColor(color, defaultBg, alpha);
      // Give explicit backgrounds a visible step down from white while
      // keeping enough contrast against the full foreground range.
      const shade =
        color === DEFAULT_COLOR ? 255 : 208 + Math.floor(brightness(color) / 8);
      return cssColor(shade * 0x010101, defaultBg, alpha);
    },
    dimOpacity: eInk ? 1 : 0.65,
  };
}

/**
 * Color and decoration shared by the coordinate grid and the reflowed prose
 * projection. Layout (grid placement, wrapping) stays with each renderer.
 */
export function runColoring(
  fg: number,
  bg: number,
  flags: number,
  palette: ReturnType<typeof terminalPalette>,
): CSSProperties {
  const reversed = (flags & FLAG_REVERSE) !== 0;
  const alpha = (flags & FLAG_DIM) !== 0 ? palette.dimOpacity : 1;
  const foreground = reversed
    ? palette.background(bg, alpha)
    : palette.foreground(fg, alpha);
  const background = reversed ? palette.foreground(fg) : palette.background(bg);
  const decorations: string[] = [];
  if (
    (flags &
      (FLAG_UNDERLINE |
        FLAG_UNDERLINE_DOUBLE |
        FLAG_UNDERLINE_CURLY |
        FLAG_UNDERLINE_DOTTED |
        FLAG_UNDERLINE_DASHED)) !==
    0
  ) {
    decorations.push("underline");
  }
  if ((flags & FLAG_STRIKE) !== 0) decorations.push("line-through");
  if ((flags & FLAG_OVERLINE) !== 0) decorations.push("overline");
  const decorationStyle =
    (flags & FLAG_UNDERLINE_CURLY) !== 0
      ? "wavy"
      : (flags & FLAG_UNDERLINE_DOTTED) !== 0
        ? "dotted"
        : (flags & FLAG_UNDERLINE_DASHED) !== 0
          ? "dashed"
          : (flags & FLAG_UNDERLINE_DOUBLE) !== 0
            ? "double"
            : "solid";

  return {
    color: foreground,
    backgroundColor: background,
    fontWeight: (flags & FLAG_BOLD) !== 0 ? 700 : 400,
    fontStyle: (flags & FLAG_ITALIC) !== 0 ? "italic" : "normal",
    textDecorationLine: decorations.length > 0 ? decorations.join(" ") : "none",
    textDecorationStyle: decorationStyle,
    textDecorationColor: foreground,
  };
}
