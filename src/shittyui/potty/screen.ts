import type { Snapshot } from "@potty/session";
import {
  groupedRuns,
  type LiveVtModel,
  type LiveVtRun,
} from "../../terminal/liveVtModel";
import {
  DEFAULT_COLOR,
  FLAG_BOLD,
  FLAG_DIM,
  FLAG_HIDDEN,
  FLAG_ITALIC,
  FLAG_REVERSE,
  FLAG_STRIKE,
  FLAG_UNDERLINE,
} from "../../terminal/snapshot";

function packed(color?: string) {
  return color ? parseInt(color.slice(1), 16) : DEFAULT_COLOR;
}

// Already decoded and validated by Potty. This host never parses terminal bytes.
export function projectScreen(
  screen: Snapshot,
  sequence: number,
): LiveVtModel & { mouseTracking: boolean } {
  const lines = Array.from({ length: screen.rows }, (): LiveVtRun[] => []);
  for (const c of screen.cells) {
    if (!c.width) continue;
    const line = lines[c.row]!;
    // Potty omits unstyled blanks. Keep spaces between words in the DOM
    // so selecting a row preserves the spacing between cells.
    const previous = line.at(-1);
    const startCol = previous ? previous.startCol + previous.columnSpan : c.col;
    const gap = c.col - startCol;
    if (gap > 0) {
      line.push({
        startCol,
        columnSpan: gap,
        text: " ".repeat(gap),
        fg: DEFAULT_COLOR,
        bg: DEFAULT_COLOR,
        flags: 0,
      });
    }
    const flags =
      (c.bold ? FLAG_BOLD : 0) |
      (c.italic ? FLAG_ITALIC : 0) |
      (c.underline ? FLAG_UNDERLINE : 0) |
      (c.strikethrough ? FLAG_STRIKE : 0) |
      (c.faint ? FLAG_DIM : 0) |
      (c.inverse ? FLAG_REVERSE : 0) |
      (c.invisible ? FLAG_HIDDEN : 0);
    line.push({
      startCol: c.col,
      columnSpan: c.width,
      text: c.invisible ? " ".repeat(c.width) : c.text,
      fg: packed(c.foreground),
      bg: packed(c.background),
      flags,
    });
  }
  const rows = lines.map((cells, sourceRow) => ({
    sourceRow,
    wrapContinuation: false,
    runs: groupedRuns(cells),
  }));
  return {
    sequence,
    mouseTracking: screen.mouseTracking === true,
    altScreen: screen.isAltScreen,
    cols: screen.cols,
    startRow: 0,
    rows,
    cursor: screen.cursorVisible
      ? { col: screen.cursorCol, row: screen.cursorRow, style: 0, text: " " }
      : null,
    defaultFg: 0xe1e7ef,
    defaultBg: 0x0d141b,
    cellCount: screen.cells.length,
    runCount: rows.reduce((n, row) => n + row.runs.length, 0),
  };
}
