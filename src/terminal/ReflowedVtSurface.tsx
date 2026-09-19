import { useCallback, useRef } from "react";

import type { LiveVtFrame } from "./LiveVtSurface";
import { reflowLiveVtLines } from "./liveVtModel";
import { RendererMetrics } from "./renderMetrics";
import { runColoring } from "./vtStyles";

interface ReflowedVtSurfaceProps {
  frame: LiveVtFrame;
  metrics: RendererMetrics;
  /** Terminal cell height, so a full screen reflows into the same space. */
  lineHeight: number;
}

/**
 * Prose projection of a cursorless primary-screen frame. Rows come from the
 * live model, so content is always the current screen; soft-wrapped rows join
 * into one logical line and styling survives per run.
 */
export function ReflowedVtSurface({
  frame,
  metrics,
  lineHeight,
}: ReflowedVtSurfaceProps) {
  const { model } = frame;
  const committed = useRef<string | null>(null);
  const commitKey = `${model.sequence}:reflow`;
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

  const lines = reflowLiveVtLines(model);
  return (
    <div
      ref={observeCommit}
      className="grid max-w-full text-sm text-zinc-300"
      style={{ lineHeight: `${lineHeight}px` }}
      aria-label="Live terminal output"
      data-vt-reflow=""
    >
      {lines.map((line, index) => (
        <div
          key={index}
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
                    model.defaultFg,
                    model.defaultBg,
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
