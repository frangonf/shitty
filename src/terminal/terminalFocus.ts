export interface TerminalInputAnchor {
  x: number;
  y: number;
}

export function terminalCursorAnchor(
  bounds: { left: number; top: number },
  cursor: { x: number; y: number },
  cell: { cellWidth: number; cellHeight: number },
): TerminalInputAnchor {
  return {
    x: bounds.left + cursor.x * cell.cellWidth + cell.cellWidth / 2,
    y: bounds.top + (cursor.y + 1) * cell.cellHeight,
  };
}

export function cursorRevealScrollTop({
  scrollTop,
  viewportHeight,
  cursorTop,
  cursorHeight,
}: {
  scrollTop: number;
  viewportHeight: number;
  cursorTop: number;
  cursorHeight: number;
}): number {
  if (viewportHeight <= 0) return scrollTop;
  if (cursorTop < scrollTop) return Math.max(0, cursorTop);
  const cursorBottom = cursorTop + cursorHeight;
  const viewportBottom = scrollTop + viewportHeight;
  return cursorBottom > viewportBottom
    ? cursorBottom - viewportHeight
    : scrollTop;
}

export function activateTerminalInput(
  input: HTMLTextAreaElement,
  anchor?: TerminalInputAnchor,
): void {
  if (anchor) {
    input.style.left = `${anchor.x}px`;
    input.style.top = `${anchor.y}px`;
  }
  if (document.activeElement === input) input.blur();
  input.focus({ preventScroll: true });
}
