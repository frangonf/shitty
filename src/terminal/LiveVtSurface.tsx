import {
  useCallback,
  useRef,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import type { TerminalTheme } from "./appearance";
import type { LiveVtModel, LiveVtRun } from "./liveVtModel";
import { RendererMetrics } from "./renderMetrics";
import { TERMINAL_FONT_SIZE } from "./terminalFont";
import {
  DEFAULT_COLOR,
  FLAG_BLINK,
  FLAG_HIDDEN,
  type CursorStyle,
} from "./snapshot";
import { runColoring, terminalPalette } from "./vtStyles";

export interface LiveVtFrame {
  model: LiveVtModel;
  /** Whole-screen model without the shell-prompt cut, used by the reflow. */
  fullModel: LiveVtModel;
  /** Monotonic timestamp captured immediately after model derivation. */
  readyAt: number;
}

interface LiveVtSurfaceProps {
  frame: LiveVtFrame;
  cellWidth: number;
  cellHeight: number;
  fontSize?: number | undefined;
  metrics: RendererMetrics;
  theme?: TerminalTheme;
  onFocusInput?: (() => void) | undefined;
}

/** Movement and duration bounds that separate a tap from a scroll gesture. */
const TAP_SLOP_PX = 10;
const TAP_MAX_DURATION_MS = 500;

function runStyle(
  run: LiveVtRun,
  palette: ReturnType<typeof terminalPalette>,
  cellHeight: number,
): CSSProperties {
  const coloring = runColoring(run.fg, run.bg, run.flags, palette);
  return {
    ...coloring,
    color: (run.flags & FLAG_HIDDEN) !== 0 ? "transparent" : coloring.color,
    gridColumn: `${run.startCol + 1} / span ${run.columnSpan}`,
    gridRow: 1,
    height: cellHeight,
    lineHeight: `${cellHeight}px`,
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
  cellHeight: number,
  foreground: string,
  theme: TerminalTheme,
): CSSProperties {
  const base: CSSProperties = {
    gridColumn: col + 1,
    gridRow: 1,
    zIndex: 1,
    height: cellHeight,
    lineHeight: `${cellHeight}px`,
    pointerEvents: "none",
    whiteSpace: "pre",
  };
  // White with difference inverts both normal and reverse-video cells.
  const color = theme === "dark" ? foreground : "#fff";
  if (theme !== "dark") base.mixBlendMode = "difference";
  switch (style) {
    case 1:
      return { ...base, borderLeft: `2px solid ${color}` };
    case 2:
      return { ...base, borderBottom: `2px solid ${color}` };
    case 3:
      return { ...base, border: `1px solid ${color}` };
    case 0:
      return {
        ...base,
        backgroundColor: color,
        mixBlendMode: "difference",
      };
  }
}

/** Coordinate-preserving HTML projection of the current primary-screen VT state. */
export function LiveVtSurface({
  frame,
  cellWidth,
  cellHeight,
  fontSize = TERMINAL_FONT_SIZE,
  metrics,
  theme = "dark",
  onFocusInput,
}: LiveVtSurfaceProps) {
  const { model } = frame;
  const committed = useRef<string | null>(null);
  const tapStart = useRef<{ x: number; y: number; at: number } | null>(null);

  const beginTap = (event: ReactPointerEvent<HTMLDivElement>): void => {
    tapStart.current = {
      x: event.clientX,
      y: event.clientY,
      at: event.timeStamp,
    };
  };
  const cancelTap = (): void => {
    tapStart.current = null;
  };
  /**
   * Focus from the click, not pointerup: a tap on selectable runs finishes its
   * native selection pass after pointerup and blurs anything focused there.
   * The pointer record still rejects drags, long presses and extra clicks.
   */
  const endTap = (event: ReactMouseEvent<HTMLDivElement>): void => {
    const start = tapStart.current;
    tapStart.current = null;
    if (!start) return;
    const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
    const elapsed = event.timeStamp - start.at;
    if (moved > TAP_SLOP_PX || elapsed > TAP_MAX_DURATION_MS) return;
    onFocusInput?.();
  };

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

  return (
    <div
      ref={observeCommit}
      className="terminal-font max-w-full overflow-x-auto overscroll-x-contain"
      aria-label="Live terminal output"
      onPointerDown={beginTap}
      onPointerCancel={cancelTap}
      onClick={endTap}
    >
      <TerminalGrid
        model={model}
        cellWidth={cellWidth}
        cellHeight={cellHeight}
        fontSize={fontSize}
        theme={theme}
      />
    </div>
  );
}

/** A decoded screen in fixed cell coordinates. The host chooses which screens to display. */
export function TerminalGrid({
  model,
  cellWidth,
  cellHeight,
  fontSize = TERMINAL_FONT_SIZE,
  theme = "dark",
}: {
  model: LiveVtModel;
  cellWidth: number;
  cellHeight: number;
  fontSize?: number;
  theme?: TerminalTheme;
}) {
  const palette = terminalPalette(model.defaultFg, model.defaultBg, theme);
  const foreground = palette.foreground(DEFAULT_COLOR);
  const background = palette.background(DEFAULT_COLOR);
  return (
    <div
      role="grid"
      aria-label={
        model.altScreen
          ? "Live alternate-screen terminal"
          : "Live primary-screen terminal"
      }
      data-sequence={model.sequence}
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
        fontSize,
        fontVariantLigatures: "none",
      }}
    >
      {model.rows.map((row, rowIndex) => (
        <div
          key={row.sourceRow}
          role="row"
          data-vt-row={row.sourceRow}
          // Give each row a measurable box for regional panel refreshes.
          style={{
            display: "grid",
            gridRow: rowIndex + 1,
            gridColumn: "1 / -1",
            gridTemplateColumns: "inherit",
          }}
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
              style={runStyle(run, palette, cellHeight)}
            >
              {(run.flags & FLAG_HIDDEN) !== 0
                ? " ".repeat(run.columnSpan)
                : run.text}
            </span>
          ))}
          {model.cursor?.row === rowIndex && (
            <span
              aria-hidden="true"
              data-vt-cursor={cursorName(model.cursor.style)}
              className="vt-cursor"
              style={cursorStyle(
                model.cursor.style,
                model.cursor.col,
                cellHeight,
                foreground,
                theme,
              )}
            />
          )}
        </div>
      ))}
    </div>
  );
}
