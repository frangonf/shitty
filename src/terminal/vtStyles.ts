import type { CSSProperties } from "react";

import type { TerminalTheme } from "./appearance";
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

function channels(color: number): [number, number, number] {
  return [(color >>> 16) & 0xff, (color >>> 8) & 0xff, color & 0xff];
}

function relativeLuminance(red: number, green: number, blue: number): number {
  const linear = (value: number): number => {
    const channel = value / 255;
    return channel <= 0.03928
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

const LIGHT_FOREGROUND = 0x1f2328;
const LIGHT_BACKGROUND = 0xffffff;
/** Contrast of the darkest text against white stays above 5:1. */
const LIGHT_TEXT_LUMINANCE = 0.14;
/** Colored backgrounds stay light enough for dark text and reversed cells. */
const LIGHT_BACKGROUND_LUMINANCE = 0.8;

/** Darken colored text until it reads on white, keeping its hue. */
function readableOnLight(color: number): number {
  let [red, green, blue] = channels(color);
  for (let step = 0; step < 8; step += 1) {
    if (relativeLuminance(red, green, blue) <= LIGHT_TEXT_LUMINANCE) break;
    red *= 0.7;
    green *= 0.7;
    blue *= 0.7;
  }
  return (Math.round(red) << 16) | (Math.round(green) << 8) | Math.round(blue);
}

/** Lift colored backgrounds toward white so dark text stays readable. */
function softOnLight(color: number): number {
  let [red, green, blue] = channels(color);
  for (let step = 0; step < 8; step += 1) {
    if (relativeLuminance(red, green, blue) >= LIGHT_BACKGROUND_LUMINANCE) {
      break;
    }
    red += (255 - red) * 0.35;
    green += (255 - green) * 0.35;
    blue += (255 - blue) * 0.35;
  }
  return (Math.round(red) << 16) | (Math.round(green) << 8) | Math.round(blue);
}

export function terminalPalette(
  defaultFg: number,
  defaultBg: number,
  theme: TerminalTheme,
) {
  const foregrounds = new Map<number, number>();
  const backgrounds = new Map<number, number>();
  const cached = (
    cache: Map<number, number>,
    color: number,
    adjust: (value: number) => number,
  ): number => {
    const known = cache.get(color);
    if (known !== undefined) return known;
    const value = adjust(color);
    cache.set(color, value);
    return value;
  };
  return {
    foreground(color: number, alpha = 1): string {
      if (theme === "dark") return cssColor(color, defaultFg, alpha);
      if (theme === "light") {
        return cssColor(
          color === DEFAULT_COLOR
            ? LIGHT_FOREGROUND
            : cached(foregrounds, color, readableOnLight),
          LIGHT_FOREGROUND,
          alpha,
        );
      }
      const shade =
        color === DEFAULT_COLOR ? 17 : 17 + Math.floor(brightness(color) / 4);
      return cssColor(shade * 0x010101, defaultFg, alpha);
    },
    background(color: number, alpha = 1): string {
      if (theme === "dark") return cssColor(color, defaultBg, alpha);
      if (theme === "light") {
        return cssColor(
          color === DEFAULT_COLOR
            ? LIGHT_BACKGROUND
            : cached(backgrounds, color, softOnLight),
          LIGHT_BACKGROUND,
          alpha,
        );
      }
      // Give explicit backgrounds a visible step down from white while
      // keeping enough contrast against the full foreground range.
      const shade =
        color === DEFAULT_COLOR ? 255 : 208 + Math.floor(brightness(color) / 8);
      return cssColor(shade * 0x010101, defaultBg, alpha);
    },
    dimOpacity: theme === "eink" ? 1 : 0.65,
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
