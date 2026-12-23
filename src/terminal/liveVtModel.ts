import {
  DEFAULT_COLOR,
  FLAG_SPACER_HEAD,
  FLAG_SPACER_TAIL,
  FLAG_WIDE,
  ROW_PROMPT,
  ROW_WRAP_CONTINUATION,
  type CursorStyle,
  type Snapshot,
} from "./snapshot";

export interface LiveVtRun {
  startCol: number;
  columnSpan: number;
  text: string;
  fg: number;
  bg: number;
  flags: number;
}

export interface LiveVtRow {
  sourceRow: number;
  wrapContinuation: boolean;
  runs: LiveVtRun[];
}

export interface LiveVtCursor {
  col: number;
  row: number;
  style: CursorStyle;
  text: string;
}

export interface LiveVtModel {
  sequence: number;
  altScreen: boolean;
  cols: number;
  startRow: number;
  rows: LiveVtRow[];
  cursor: LiveVtCursor | null;
  defaultFg: number;
  defaultBg: number;
  cellCount: number;
  runCount: number;
}

interface RowMetadata {
  rows: number;
  rowFlags: (row: number) => number;
}

interface VisualCell extends LiveVtRun {
  defaultBlank: boolean;
}

/**
 * Skip the shell prompt and any soft-wrapped command rows. If the prompt has
 * already entered scrollback, the visible viewport belongs to the running
 * command and starts at row zero.
 */
export function findLiveSurfaceStartRow(snapshot: RowMetadata): number {
  let promptRow = -1;
  for (let row = 0; row < snapshot.rows; row += 1) {
    if ((snapshot.rowFlags(row) & ROW_PROMPT) !== 0) promptRow = row;
  }
  if (promptRow < 0) return 0;

  let startRow = promptRow + 1;
  while (
    startRow < snapshot.rows &&
    (snapshot.rowFlags(startRow) & ROW_WRAP_CONTINUATION) !== 0
  ) {
    startRow += 1;
  }
  return Math.min(startRow, Math.max(0, snapshot.rows - 1));
}

function visualCells(snapshot: Snapshot, row: number): VisualCell[] {
  const cells: VisualCell[] = [];
  const base = row * snapshot.cols;
  for (let col = 0; col < snapshot.cols; col += 1) {
    const index = base + col;
    const flags = snapshot.cellFlags(index);
    if ((flags & (FLAG_SPACER_HEAD | FLAG_SPACER_TAIL)) !== 0) continue;

    const codepoint = snapshot.cellCodepoint(index);
    const fg = snapshot.cellFg(index);
    const bg = snapshot.cellBg(index);
    const text = codepoint === 0 ? " " : snapshot.graphemeAt(index);
    cells.push({
      startCol: col,
      columnSpan: (flags & FLAG_WIDE) !== 0 ? 2 : 1,
      text,
      fg,
      bg,
      flags,
      defaultBlank:
        (codepoint === 0 || codepoint === 32) &&
        fg === DEFAULT_COLOR &&
        bg === DEFAULT_COLOR &&
        flags === 0,
    });
  }

  while (cells.at(-1)?.defaultBlank) cells.pop();
  return cells;
}

export function groupedRuns(cells: readonly LiveVtRun[]): LiveVtRun[] {
  const runs: LiveVtRun[] = [];
  for (const cell of cells) {
    const previous = runs.at(-1);
    if (
      previous &&
      previous.startCol + previous.columnSpan === cell.startCol &&
      previous.fg === cell.fg &&
      previous.bg === cell.bg &&
      previous.flags === cell.flags
    ) {
      previous.columnSpan += cell.columnSpan;
      previous.text += cell.text;
      continue;
    }
    runs.push({
      startCol: cell.startCol,
      columnSpan: cell.columnSpan,
      text: cell.text,
      fg: cell.fg,
      bg: cell.bg,
      flags: cell.flags,
    });
  }
  return runs;
}

export interface ReflowSegment {
  text: string;
  fg: number;
  bg: number;
  flags: number;
}

export interface ReflowLine {
  segments: ReflowSegment[];
}

/**
 * Project the current screen as one reflow line per terminal row. Rows are
 * never joined: a TUI that paints full-width borders and tables writes its
 * rows without newlines, and merging them would shred the frame into a wrap.
 * Content stays current because it comes from the live model, unlike the
 * semantic output selection which stops at zone boundaries.
 */
export function reflowLiveVtLines(model: LiveVtModel): ReflowLine[] {
  return model.rows.map((row) => ({
    segments: row.runs.map((run) => ({
      text: run.text,
      fg: run.fg,
      bg: run.bg,
      flags: run.flags,
    })),
  }));
}

export function populatedLiveRowCount(model: LiveVtModel): number {
  let lastOccupiedRow = -1;
  for (let index = model.rows.length - 1; index >= 0; index -= 1) {
    if (model.rows[index]!.runs.length === 0) continue;
    lastOccupiedRow = index;
    break;
  }
  if (lastOccupiedRow < 0) return 0;

  let lines = 0;
  for (let index = 0; index <= lastOccupiedRow; index += 1) {
    if (index === 0 || !model.rows[index]!.wrapContinuation) lines += 1;
  }
  return lines;
}

/**
 * Keep the cursor row and everything below it rigid. Rows above the cursor are
 * safe to present from Rust's logical output projection, so ordinary output
 * can reflow while the mutable editor/footer retains terminal coordinates.
 */
export function trimLiveVtModelToCursor(model: LiveVtModel): LiveVtModel {
  if (!model.cursor || model.cursor.row === 0) return model;
  const rows = model.rows.slice(model.cursor.row);
  return {
    ...model,
    startRow: model.startRow + model.cursor.row,
    rows,
    cursor: { ...model.cursor, row: 0 },
    cellCount: model.cols * rows.length,
    runCount: rows.reduce((count, row) => count + row.runs.length, 0),
  };
}

/** Convert Rust-decoded cells into grouped, coordinate-preserving HTML runs. */
export interface LiveVtModelOptions {
  /**
   * Start at the top of the screen instead of after the shell prompt. The
   * cursorless reflow renders the whole current screen, so an agent TUI that
   * flags its own editor row as a prompt must not cut everything above it.
   */
  fullScreen?: boolean;
}

export function deriveLiveVtModel(
  snapshot: Snapshot,
  options: LiveVtModelOptions = {},
): LiveVtModel {
  const startRow = options.fullScreen ? 0 : findLiveSurfaceStartRow(snapshot);
  const rows: LiveVtRow[] = [];
  let runCount = 0;
  for (let row = startRow; row < snapshot.rows; row += 1) {
    const runs = groupedRuns(visualCells(snapshot, row));
    runCount += runs.length;
    rows.push({
      sourceRow: row,
      wrapContinuation: (snapshot.rowFlags(row) & ROW_WRAP_CONTINUATION) !== 0,
      runs,
    });
  }

  const cursor =
    snapshot.cursorVisible && snapshot.cursorY >= startRow
      ? {
          col: snapshot.cursorX,
          row: snapshot.cursorY - startRow,
          style: snapshot.cursorStyle,
          text:
            snapshot.graphemeAt(
              snapshot.cursorY * snapshot.cols + snapshot.cursorX,
            ) || " ",
        }
      : null;

  return {
    sequence: snapshot.sequence,
    altScreen: snapshot.altScreen,
    cols: snapshot.cols,
    startRow,
    rows,
    cursor,
    defaultFg: snapshot.defaultFg,
    defaultBg: snapshot.defaultBg,
    cellCount: snapshot.cols * rows.length,
    runCount,
  };
}

/** Derive the prompt-cut view without regrouping the same decoded cells. */
export function afterPrompt(full: LiveVtModel, startRow: number): LiveVtModel {
  if (startRow === 0) return full;
  const rows = full.rows.slice(startRow);
  const cursor =
    full.cursor && full.cursor.row >= startRow
      ? { ...full.cursor, row: full.cursor.row - startRow }
      : null;
  return {
    ...full,
    startRow,
    rows,
    cursor,
    cellCount: full.cols * rows.length,
    runCount: rows.reduce((n, row) => n + row.runs.length, 0),
  };
}
