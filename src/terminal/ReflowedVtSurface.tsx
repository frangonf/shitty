import { useCallback, useLayoutEffect, useRef } from "react";

import type { TerminalTheme } from "./appearance";
import type { LiveVtFrame } from "./LiveVtSurface";
import { reflowLiveVtLines } from "./liveVtModel";
import { RendererMetrics } from "./renderMetrics";
import { TERMINAL_FONT_SIZE } from "./terminalFont";
import { runColoring, terminalPalette } from "./vtStyles";

interface ReflowedVtSurfaceProps {
  frame: LiveVtFrame;
  metrics: RendererMetrics;
  theme: TerminalTheme;
  /** Terminal cell height, so a full screen reflows into the same space. */
  lineHeight: number;
  /** Terminal cell width, so reflowed rows keep the grid's column pitch. */
  cellWidth: number;
}

/**
 * Prose projection of a cursorless primary-screen frame. Rows come from the
 * live model, so content is always the current screen; soft-wrapped rows join
 * into one logical line and styling survives per run. The column pitch matches
 * the terminal grid, so a full-width row of a TUI reaches the screen edge
 * instead of shrinking into a narrow column.
 */
export function ReflowedVtSurface({
  frame,
  metrics,
  theme,
  lineHeight,
  cellWidth,
}: ReflowedVtSurfaceProps) {
  const { model } = frame;
  const surface = useRef<HTMLDivElement | null>(null);
  const committed = useRef<string | null>(null);

  // The DOM font advance is not exposed to CSS, so measure it once and scale
  // the font until one character occupies exactly one terminal cell. Letter
  // spacing would open gaps between box-drawing glyphs and shatter TUI frames.
  useLayoutEffect(() => {
    const node = surface.current;
    if (!node) return;
    const probe = document.createElement("span");
    probe.className = "terminal-font";
    probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font-size:${TERMINAL_FONT_SIZE}px;`;
    probe.textContent = "0".repeat(20);
    document.body.appendChild(probe);
    const advance = probe.getBoundingClientRect().width / 20;
    probe.remove();
    if (advance > 0) {
      node.style.fontSize = `${(TERMINAL_FONT_SIZE * cellWidth) / advance}px`;
      node.style.letterSpacing = "0px";
    }
  }, [cellWidth]);

  const commitKey = `${model.sequence}:reflow`;
  const observeCommit = useCallback(
    (node: HTMLDivElement | null): void => {
      surface.current = node;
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

  const lines = reflowLiveVtLines(model);
  const palette = terminalPalette(model.defaultFg, model.defaultBg, theme);
  return (
    <div
      ref={observeCommit}
      className="grid max-w-full px-2 text-zinc-300"
      style={{
        fontSize: `${TERMINAL_FONT_SIZE}px`,
        lineHeight: `${lineHeight}px`,
      }}
      aria-label="Live terminal output"
      data-vt-reflow=""
    >
      {lines.map((line, index) => (
        <div
          key={index}
          data-vt-row={index}
          className="terminal-font min-w-0 break-words whitespace-pre-wrap"
        >
          {line.segments.length === 0
            ? "\u00a0"
            : line.segments.map((segment, segmentIndex) => (
                <span
                  key={segmentIndex}
                  style={runColoring(
                    segment.fg,
                    segment.bg,
                    segment.flags,
                    palette,
                  )}
                >
                  {segment.text}
                </span>
              ))}
        </div>
      ))}
    </div>
  );
}
