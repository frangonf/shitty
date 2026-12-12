export type TerminalViewMode = "blocks" | "terminal";

export const DEFAULT_VIEW_STORAGE_KEY = "shitty:default-view";

export function parseDefaultView(value: string | null): TerminalViewMode {
  return value === "blocks" ? "blocks" : "terminal";
}

export function presentedTerminalViewMode(
  selected: TerminalViewMode,
  alternateScreen: boolean,
): TerminalViewMode {
  return alternateScreen ? "terminal" : selected;
}

/**
 * Whether the full-height ShittyUI feed is the presented primary-screen view.
 * Alternate-screen applications, a known-missing shell integration, and a
 * pending integration that never confirms all require a full terminal grid.
 * The selected ShittyUI preference stays unchanged.
 */
export function presentsShittyUiFeed(
  selected: TerminalViewMode,
  alternateScreen: boolean,
  shittyUiAvailable: boolean | null,
  integrationTimedOut: boolean,
): boolean {
  return (
    presentedTerminalViewMode(selected, alternateScreen) === "blocks" &&
    shittyUiAvailable !== false &&
    !integrationTimedOut
  );
}

/** Input returns to live only when the conversation is the presented view. */
export function shouldRevealLiveFeedForInput(feedPresented: boolean): boolean {
  return feedPresented;
}

const MODE_SWIPE_MINIMUM_PX = 48;
const MODE_SWIPE_DIRECTION_RATIO = 1.25;

export function modeAfterHeaderSwipe(
  selected: TerminalViewMode,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
): TerminalViewMode {
  const horizontal = endX - startX;
  const vertical = endY - startY;
  if (
    Math.abs(horizontal) < MODE_SWIPE_MINIMUM_PX ||
    Math.abs(horizontal) < Math.abs(vertical) * MODE_SWIPE_DIRECTION_RATIO
  ) {
    return selected;
  }
  return horizontal < 0 ? "terminal" : "blocks";
}
