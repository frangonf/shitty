import {
  FLAG_HIDDEN,
  FLAG_SPACER_HEAD,
  FLAG_SPACER_TAIL,
  FLAG_WIDE,
  ROW_WRAPPED,
  ROW_WRAP_CONTINUATION,
  type Snapshot,
} from "./snapshot";

type Grid = Pick<
  Snapshot,
  "cols" | "rows" | "rowFlags" | "cellFlags" | "graphemeAt"
>;

/** Inclusive offsets into a single, immutable viewport. */
export interface CellRange {
  start: number;
  end: number;
}

export function cellRange(
  grid: Grid,
  anchor: number,
  focus: number,
): CellRange {
  let start = Math.min(anchor, focus);
  let end = Math.max(anchor, focus);
  if (start % grid.cols > 0 && grid.cellFlags(start) & FLAG_SPACER_TAIL)
    start--;
  if ((end + 1) % grid.cols !== 0 && grid.cellFlags(end) & FLAG_WIDE) end++;
  return { start, end };
}

/** A drag can leave the grid while the pointer is captured. */
export function cellAt(
  grid: Grid,
  bounds: DOMRect,
  x: number,
  y: number,
): number {
  const offset = (point: number, size: number, count: number) =>
    Math.min(count - 1, Math.max(0, Math.floor((point * count) / (size || 1))));
  const row = offset(y - bounds.top, bounds.height, grid.rows);
  return row * grid.cols + offset(x - bounds.left, bounds.width, grid.cols);
}

export function selectedText(grid: Grid, { start, end }: CellRange): string {
  let text = "";
  let padding = 0;
  for (let index = start; index <= end; index++) {
    const flags = grid.cellFlags(index);
    if (!(flags & (FLAG_SPACER_HEAD | FLAG_SPACER_TAIL))) {
      const glyph = flags & FLAG_HIDDEN ? "" : grid.graphemeAt(index);
      if (glyph === "" || glyph === " ") {
        padding += flags & FLAG_WIDE ? 2 : 1;
      } else {
        text += " ".repeat(padding) + glyph;
        padding = 0;
      }
    }
    if (index === end || (index + 1) % grid.cols !== 0) continue;
    const row = Math.floor(index / grid.cols);
    // Keep word separators across soft wraps. Discard terminal padding at
    // real line boundaries while preserving indentation and blank lines.
    if (
      !(grid.rowFlags(row) & ROW_WRAPPED) &&
      !(grid.rowFlags(row + 1) & ROW_WRAP_CONTINUATION)
    ) {
      text += "\n";
      padding = 0;
    }
  }
  return text.replace(/\n+$/u, "");
}
