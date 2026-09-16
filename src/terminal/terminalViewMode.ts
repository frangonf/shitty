export type TerminalViewMode = "blocks" | "terminal";

export function showsCompletedBlocks(
  selected: TerminalViewMode,
  alternateScreen: boolean,
  blockCount: number,
): boolean {
  return (
    blockCount > 0 &&
    presentedTerminalViewMode(selected, alternateScreen) === "blocks"
  );
}

export function presentedTerminalViewMode(
  selected: TerminalViewMode,
  alternateScreen: boolean,
): TerminalViewMode {
  return alternateScreen ? "terminal" : selected;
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
