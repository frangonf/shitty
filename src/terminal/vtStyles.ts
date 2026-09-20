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

export function cssColor(packed: number, fallback: number, alpha = 1): string {
  const value = packed === DEFAULT_COLOR ? fallback : packed;
  const channels = `${(value >>> 16) & 0xff}, ${(value >>> 8) & 0xff}, ${value & 0xff}`;
  return alpha === 1 ? `rgb(${channels})` : `rgba(${channels}, ${alpha})`;
}

/**
 * Color and decoration shared by the coordinate grid and the reflowed prose
 * projection. Layout (grid placement, wrapping) stays with each renderer.
 */
export function runColoring(
  fg: number,
  bg: number,
  flags: number,
  defaultFg: number,
  defaultBg: number,
): CSSProperties {
  const reversed = (flags & FLAG_REVERSE) !== 0;
  const foreground = reversed
    ? cssColor(bg, defaultBg, (flags & FLAG_DIM) !== 0 ? 0.65 : 1)
    : cssColor(fg, defaultFg, (flags & FLAG_DIM) !== 0 ? 0.65 : 1);
  const background = reversed
    ? cssColor(fg, defaultFg)
    : cssColor(bg, defaultBg);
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
