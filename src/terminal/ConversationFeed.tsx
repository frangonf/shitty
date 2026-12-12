import { forwardRef, useMemo } from "react";
import {
  ShittyUi,
  type ShittyUiHandle,
  type ShittyUiProps,
  type RunningSurface,
} from "../shittyui/react";
import { LiveVtSurface, type LiveVtFrame } from "./LiveVtSurface";
import { populatedLiveRowCount, trimLiveVtModelToCursor } from "./liveVtModel";
import { ReflowedVtSurface } from "./ReflowedVtSurface";
import { getRendererFlag } from "./rendererFlags";
import type { RendererMetrics } from "./renderMetrics";

export type ConversationFeedHandle = ShittyUiHandle;
interface ConversationFeedProps extends Omit<
  ShittyUiProps,
  "renderRunning" | "subscribeBack" | "theme"
> {
  eInk?: boolean;
  liveVtFrame: LiveVtFrame | null;
  cellWidth: number;
  cellHeight: number;
  rendererMetrics: RendererMetrics;
}

function subscribeBack(close: () => void) {
  const back = (event: Event) => {
    event.preventDefault();
    close();
  };
  window.addEventListener("shitty:back", back, true);
  return () => window.removeEventListener("shitty:back", back, true);
}

/** The app supplies its own VT surface, feature flags and Android back event. */
export const ConversationFeed = /*#__PURE__*/ forwardRef<
  ConversationFeedHandle,
  ConversationFeedProps
>(function ConversationFeed(
  {
    liveVtFrame,
    cellWidth,
    cellHeight,
    rendererMetrics,
    eInk = false,
    ...props
  },
  ref,
) {
  const legacy = useMemo(() => getRendererFlag("legacyLiveLayout"), []);
  const reflowCursorless = useMemo(
    () => legacy && !getRendererFlag("legacyCursorlessGrid"),
    [legacy],
  );
  const renderRunning: RunningSurface = (item) => {
    if (!liveVtFrame || liveVtFrame.model.altScreen) return null;
    const full = liveVtFrame.fullModel;
    if (reflowCursorless && full.cursor === null && full.rows.length > 0) {
      return {
        output: [],
        surface: (
          <ReflowedVtSurface
            frame={{ ...liveVtFrame, model: full }}
            metrics={rendererMetrics}
            lineHeight={cellHeight}
            cellWidth={cellWidth}
            eInk={eInk}
          />
        ),
      };
    }
    // Neither a hidden cursor nor a prompt-like row identifies immutable text.
    // A program may repaint any part of the screen on its next frame.
    const model = legacy ? trimLiveVtModelToCursor(liveVtFrame.model) : full;
    return {
      output: legacy
        ? item.output.slice(
            0,
            Math.max(0, item.output.length - populatedLiveRowCount(model)),
          )
        : [],
      surface: (
        <LiveVtSurface
          frame={{ ...liveVtFrame, model }}
          cellWidth={cellWidth}
          cellHeight={cellHeight}
          metrics={rendererMetrics}
          eInk={eInk}
          onFocusInput={props.onFocusInput}
        />
      ),
    };
  };
  return (
    <ShittyUi
      {...props}
      ref={ref}
      subscribeBack={subscribeBack}
      renderRunning={renderRunning}
    />
  );
});
