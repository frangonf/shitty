import { useCallback, useRef, type CSSProperties } from "react";

import type { LiveVtModel, LiveVtRun } from "./liveVtModel";
import { RendererMetrics } from "./renderMetrics";
import {
  DEFAULT_COLOR,
  FLAG_BLINK,
  FLAG_BOLD,
  FLAG_DIM,
  FLAG_HIDDEN,
  FLAG_ITALIC,
  FLAG_OVERLINE,
  FLAG_REVERSE,
  FLAG_STRIKE,
  FLAG_UNDERLINE,
  FLAG_UNDERLINE_CURLY,
  FLAG_UNDERLINE_DASHED,
  FLAG_UNDERLINE_DOTTED,
  FLAG_UNDERLINE_DOUBLE,
  type CursorStyle,
} from "./snapshot";

export interface LiveVtFrame {
  model: LiveVtModel;
  /** Monotonic timestamp captured immediately after model derivation. */
  readyAt: number;
}

interface LiveVtSurfaceProps {
  frame: LiveVtFrame;
  cellWidth: number;
  cellHeight: number;
  metrics: RendererMetrics;
  onFocusInput?: () => void;
}

function cssColor(packed: number, fallback: number, alpha = 1): string {
  const value = packed === DEFAULT_COLOR ? fallback : packed;
  const channels = `${(value >>> 16) & 0xff}, ${(value >>> 8) & 0xff}, ${value & 0xff}`;
  return alpha === 1 ? `rgb(${channels})` : `rgba(${channels}, ${alpha})`;
}

function runStyle(
  run: LiveVtRun,
  defaultFg: number,
  defaultBg: number,
  row: number,
  cellHeight: number,
): CSSProperties {
  const reversed = (run.flags & FLAG_REVERSE) !== 0;
  const foreground = reversed
    ? cssColor(run.bg, defaultBg, (run.flags & FLAG_DIM) !== 0 ? 0.65 : 1)
    : cssColor(run.fg, defaultFg, (run.flags & FLAG_DIM) !== 0 ? 0.65 : 1);
  const background = reversed
    ? cssColor(run.fg, defaultFg)
    : cssColor(run.bg, defaultBg);
  const decorations: string[] = [];
  if (
    (run.flags &
      (FLAG_UNDERLINE |
        FLAG_UNDERLINE_DOUBLE |
        FLAG_UNDERLINE_CURLY |
        FLAG_UNDERLINE_DOTTED |
        FLAG_UNDERLINE_DASHED)) !==
    0
  ) {
    decorations.push("underline");
  }
  if ((run.flags & FLAG_STRIKE) !== 0) decorations.push("line-through");
  if ((run.flags & FLAG_OVERLINE) !== 0) decorations.push("overline");
  const decorationStyle =
    (run.flags & FLAG_UNDERLINE_CURLY) !== 0
      ? "wavy"
      : (run.flags & FLAG_UNDERLINE_DOTTED) !== 0
        ? "dotted"
        : (run.flags & FLAG_UNDERLINE_DASHED) !== 0
          ? "dashed"
          : (run.flags & FLAG_UNDERLINE_DOUBLE) !== 0
            ? "double"
            : "solid";

  return {
    gridColumn: `${run.startCol + 1} / span ${run.columnSpan}`,
    gridRow: row + 1,
    height: cellHeight,
    lineHeight: `${cellHeight}px`,
    color: (run.flags & FLAG_HIDDEN) !== 0 ? "transparent" : foreground,
    backgroundColor: background,
    fontWeight: (run.flags & FLAG_BOLD) !== 0 ? 700 : 400,
    fontStyle: (run.flags & FLAG_ITALIC) !== 0 ? "italic" : "normal",
    textDecorationLine: decorations.length > 0 ? decorations.join(" ") : "none",
    textDecorationStyle: decorationStyle,
    textDecorationColor: foreground,
    whiteSpace: "pre",
    overflow: "hidden",
  };
}

function cursorName(style: CursorStyle): string {
  return ["block", "bar", "underline", "hollow"][style] ?? "block";
}

function cursorStyle(
  style: CursorStyle,
  col: number,
  row: number,
  cellHeight: number,
  foreground: string,
): CSSProperties {
  const base: CSSProperties = {
    gridColumn: col + 1,
    gridRow: row + 1,
    zIndex: 1,
    height: cellHeight,
    lineHeight: `${cellHeight}px`,
    pointerEvents: "none",
    whiteSpace: "pre",
  };
  switch (style) {
    case 1:
      return { ...base, borderLeft: `2px solid ${foreground}` };
    case 2:
      return { ...base, borderBottom: `2px solid ${foreground}` };
    case 3:
      return { ...base, border: `1px solid ${foreground}` };
    case 0:
      return {
        ...base,
        backgroundColor: foreground,
        mixBlendMode: "difference",
      };
  }
}

/** Coordinate-preserving HTML projection of the current primary-screen VT state. */
export function LiveVtSurface({
  frame,
  cellWidth,
  cellHeight,
  metrics,
  onFocusInput,
}: LiveVtSurfaceProps) {
  const { model } = frame;
  const committed = useRef<string | null>(null);
  const commitKey = `${model.sequence}:${cellWidth}:${cellHeight}`;
  const observeCommit = useCallback(
    (node: HTMLDivElement | null): void => {
      if (!node || committed.current === commitKey) return;
      committed.current = commitKey;
      metrics.recordTiming(
        "commit",
        Math.max(0, performance.now() - frame.readyAt),
      );
      metrics.frameCommitted({
        revision: model.sequence,
        cells: model.cellCount,
        runs: model.runCount,
      });
    },
    [
      commitKey,
      frame.readyAt,
      metrics,
      model.cellCount,
      model.runCount,
      model.sequence,
    ],
  );

  if (model.altScreen) return null;

  const foreground = cssColor(DEFAULT_COLOR, model.defaultFg);
  const background = cssColor(DEFAULT_COLOR, model.defaultBg);
  return (
    <div
      ref={observeCommit}
      className="terminal-font max-w-full overflow-x-auto overscroll-x-contain"
      aria-label="Live terminal output"
      onPointerDown={(event) => {
        if (event.pointerType !== "touch") return;
        event.stopPropagation();
        onFocusInput?.();
      }}
    >
      <div
        role="grid"
        aria-label="Live primary-screen terminal"
        aria-colcount={model.cols}
        aria-rowcount={model.rows.length}
        className="relative w-max select-text"
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(${model.cols}, ${cellWidth}px)`,
          gridTemplateRows: `repeat(${model.rows.length}, ${cellHeight}px)`,
          width: model.cols * cellWidth,
          minHeight: model.rows.length * cellHeight,
          color: foreground,
          backgroundColor: background,
          fontSize: 16,
          fontVariantLigatures: "none",
        }}
      >
        {model.rows.map((row, rowIndex) => (
          <div
            key={row.sourceRow}
            role="row"
            data-vt-row={row.sourceRow}
            style={{ display: "contents" }}
          >
            {row.runs.map((run) => (
              <span
                key={run.startCol}
                role="gridcell"
                aria-colindex={run.startCol + 1}
                aria-colspan={run.columnSpan}
                data-vt-run={`${row.sourceRow}:${run.startCol}`}
                className={
                  (run.flags & FLAG_BLINK) !== 0 ? "vt-blink" : undefined
                }
                style={runStyle(
                  run,
                  model.defaultFg,
                  model.defaultBg,
                  rowIndex,
                  cellHeight,
                )}
              >
                {run.text}
              </span>
            ))}
          </div>
        ))}
        {model.cursor && (
          <span
            aria-hidden="true"
            data-vt-cursor={cursorName(model.cursor.style)}
            className="vt-cursor"
            style={cursorStyle(
              model.cursor.style,
              model.cursor.col,
              model.cursor.row,
              cellHeight,
              foreground,
            )}
          />
        )}
      </div>
    </div>
  );
}
