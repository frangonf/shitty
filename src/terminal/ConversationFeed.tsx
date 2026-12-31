import { forwardRef, useEffect, useMemo, useRef } from "react";
import {
  ShittyUi,
  type ShittyUiHandle,
  type ShittyUiProps,
  type RunningSurface,
} from "@shittyui/react";
import type { TerminalTheme } from "./appearance";
import { clipRefreshBounds, type RefreshBounds } from "./refreshBounds";
import { LiveVtSurface, type LiveVtFrame } from "./LiveVtSurface";
import { populatedLiveRowCount, trimLiveVtModelToCursor } from "./liveVtModel";
import { ReflowedVtSurface } from "./ReflowedVtSurface";
import { getRendererFlag } from "./rendererFlags";
import { useExperiment, useResultPlugins } from "./readerPreferences";
import type { RendererMetrics } from "./renderMetrics";

export type ConversationFeedHandle = ShittyUiHandle;
interface ConversationFeedProps extends Omit<
  ShittyUiProps,
  "renderRunning" | "subscribeBack" | "theme"
> {
  theme?: TerminalTheme;
  liveVtFrame: LiveVtFrame | null;
  cellWidth: number;
  cellHeight: number;
  fontSize?: number;
  rendererMetrics: RendererMetrics;
  onRefreshRegion?: ((region: RefreshBounds) => void) | undefined;
}

/** Screen rows, output lines, then the whole item when nothing smaller changed. */
const REFRESH_REGION = "[data-vt-row], [data-output-line], [data-feed-item]";
const CONVERSATION = '[aria-label="ShittyUI conversation"]';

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
    fontSize,
    rendererMetrics,
    theme = "dark",
    onRefreshRegion,
    presented = true,
    ...props
  },
  ref,
) {
  const root = useRef<HTMLDivElement>(null);
  const plugins = useResultPlugins();
  const paged = useExperiment("pagedResults");
  useEffect(() => {
    const feed = root.current;
    if (!onRefreshRegion || !feed || !presented) return;

    // A paged result covers the live feed. Report only page turns and layout
    // changes while it is open, then refresh the newly exposed reader once.
    let lastPage: string | undefined;
    const reportPage = () => {
      const reader = feed.firstElementChild;
      if (!reader) return false;
      // Avoid scanning retained output on every live grid mutation.
      const current = Array.from(reader.children).find((child) =>
        child.hasAttribute("data-paper-page"),
      );
      const page = current?.getAttribute("data-paper-page") ?? undefined;
      if (page === lastPage) return !!current;
      lastPage = page;
      onRefreshRegion((current ?? reader).getBoundingClientRect());
      return true;
    };
    reportPage();

    const observer = new MutationObserver((changes) => {
      if (reportPage()) return;
      const regions = new Set<Element>();
      for (const change of changes) {
        const targets =
          change.addedNodes.length && !change.removedNodes.length
            ? Array.from(change.addedNodes)
            : [change.target];
        for (const target of targets) {
          const element =
            target instanceof Element ? target : target.parentElement;
          const region = element?.closest(REFRESH_REGION);
          if (region && feed.contains(region)) regions.add(region);
        }
      }
      for (const region of regions) {
        const scroller = region.closest(CONVERSATION);
        if (!scroller) continue;
        onRefreshRegion(
          clipRefreshBounds(
            region.getBoundingClientRect(),
            scroller.getBoundingClientRect(),
          ),
        );
      }
    });
    observer.observe(feed, {
      subtree: true,
      childList: true,
      characterData: true,
      // Cursor motion and changes to run colors can leave text untouched.
      attributeFilter: ["style", "class", "data-paper-page"],
    });
    return () => observer.disconnect();
  }, [onRefreshRegion, presented]);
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
            theme={theme}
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
          fontSize={fontSize}
          cellWidth={cellWidth}
          cellHeight={cellHeight}
          metrics={rendererMetrics}
          theme={theme}
          onFocusInput={props.onFocusInput}
        />
      ),
    };
  };
  return (
    <div ref={root} className="contents">
      <ShittyUi
        presented={presented}
        resultPlugins={plugins}
        pagedResults={paged}
        {...props}
        ref={ref}
        subscribeBack={subscribeBack}
        renderRunning={renderRunning}
      />
    </div>
  );
});
