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

// Already decoded and validated by Potty. This host never parses terminal bytes.
interface Cell {
  row: number;
  col: number;
  width: 0 | 1 | 2;
  text: string;
  foreground?: string;
  background?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  faint?: boolean;
  inverse?: boolean;
  invisible?: boolean;
}
export interface Screen {
  cols: number;
  rows: number;
  cells: Cell[];
  cursorVisible: boolean;
  cursorRow: number;
  cursorCol: number;
  isAltScreen: boolean;
  mouseTracking?: boolean;
}
function packed(color?: string) {
  return color ? parseInt(color.slice(1), 16) : DEFAULT_COLOR;
}

export function projectScreen(
  screen: Screen,
  sequence: number,
): LiveVtModel & { mouseTracking: boolean } {
  const lines = Array.from({ length: screen.rows }, (): LiveVtRun[] => []);
  for (const c of screen.cells) {
    if (!c.width) continue;
    const flags =
      (c.bold ? FLAG_BOLD : 0) |
      (c.italic ? FLAG_ITALIC : 0) |
      (c.underline ? FLAG_UNDERLINE : 0) |
      (c.strikethrough ? FLAG_STRIKE : 0) |
      (c.faint ? FLAG_DIM : 0) |
      (c.inverse ? FLAG_REVERSE : 0) |
      (c.invisible ? FLAG_HIDDEN : 0);
    lines[c.row]!.push({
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

// A bounded copy of the final visible primary grid. Never label this as stdout.
export function screenText(model: LiveVtModel | null) {
  if (!model || model.altScreen) return "";
  return model.rows
    .map(({ runs }) => {
      let text = "",
        col = 0;
      for (const run of runs) {
        text += " ".repeat(Math.max(0, run.startCol - col)) + run.text;
        col = run.startCol + run.columnSpan;
      }
      return text.trimEnd();
    })
    .join("\n")
    .trimEnd()
    .slice(0, 65536);
}
