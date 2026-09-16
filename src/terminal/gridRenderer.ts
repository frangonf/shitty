import {
  DEFAULT_COLOR,
  FLAG_BOLD,
  FLAG_DIM,
  FLAG_HIDDEN,
  FLAG_ITALIC,
  FLAG_OVERLINE,
  FLAG_REVERSE,
  FLAG_SPACER_HEAD,
  FLAG_SPACER_TAIL,
  FLAG_STRIKE,
  FLAG_UNDERLINE,
  FLAG_UNDERLINE_CURLY,
  FLAG_UNDERLINE_DASHED,
  FLAG_UNDERLINE_DOTTED,
  FLAG_UNDERLINE_DOUBLE,
  FLAG_WIDE,
  ROW_DIRTY,
  type Snapshot,
} from "./snapshot";

export interface GridMetrics {
  cellWidth: number;
  cellHeight: number;
  baseline: number;
  fontSize: number;
  fontFamily: string;
}

export interface GridSize {
  cols: number;
  rows: number;
}

export interface PaintRun {
  startCol: number;
  columnSpan: number;
  text: string;
  fg: number;
  bg: number;
  flags: number;
}

export function measureGridMetrics(
  context: CanvasRenderingContext2D,
  fontSize: number,
  fontFamily: string,
): GridMetrics {
  context.font = `${fontSize}px ${fontFamily}`;
  const measurement = context.measureText("MMMMMMMMMM");
  const ascent = measurement.actualBoundingBoxAscent || fontSize * 0.8;
  const descent = measurement.actualBoundingBoxDescent || fontSize * 0.2;
  return {
    cellWidth: Math.ceil(measurement.width / 10),
    cellHeight: Math.ceil(Math.max(fontSize * 1.2, ascent + descent + 2)),
    baseline: Math.ceil(ascent + 1),
    fontSize,
    fontFamily,
  };
}

export function fitGrid(
  width: number,
  height: number,
  metrics: GridMetrics,
): GridSize {
  return {
    cols: Math.max(1, Math.floor(width / metrics.cellWidth)),
    rows: Math.max(1, Math.floor(height / metrics.cellHeight)),
  };
}

export function deriveRowRuns(snapshot: Snapshot, row: number): PaintRun[] {
  const runs: PaintRun[] = [];
  const base = row * snapshot.cols;
  for (let col = 0; col < snapshot.cols; col += 1) {
    const index = base + col;
    const flags = snapshot.cellFlags(index);
    if ((flags & (FLAG_SPACER_HEAD | FLAG_SPACER_TAIL)) !== 0) {
      continue;
    }
    const codepoint = snapshot.cellCodepoint(index);
    const bg = snapshot.cellBg(index);
    const isDefaultBlank =
      (codepoint === 0 || codepoint === 32) &&
      bg === DEFAULT_COLOR &&
      flags === 0;
    if (isDefaultBlank) {
      continue;
    }
    runs.push({
      startCol: col,
      columnSpan: (flags & FLAG_WIDE) !== 0 ? 2 : 1,
      text: codepoint === 0 ? "" : snapshot.graphemeAt(index),
      fg: snapshot.cellFg(index),
      bg,
      flags,
    });
  }
  return runs;
}

function cssColor(packed: number, fallback: number): string {
  const value = packed === DEFAULT_COLOR ? fallback : packed;
  const red = (value >>> 16) & 0xff;
  const green = (value >>> 8) & 0xff;
  const blue = value & 0xff;
  return `rgb(${red}, ${green}, ${blue})`;
}

function setRunFont(
  context: CanvasRenderingContext2D,
  metrics: GridMetrics,
  flags: number,
): void {
  const italic = (flags & FLAG_ITALIC) !== 0 ? "italic " : "";
  const weight = (flags & FLAG_BOLD) !== 0 ? "700 " : "400 ";
  context.font = `${italic}${weight}${metrics.fontSize}px ${metrics.fontFamily}`;
}

function paintDecorations(
  context: CanvasRenderingContext2D,
  startCol: number,
  columnSpan: number,
  flags: number,
  row: number,
  metrics: GridMetrics,
  color: string,
): void {
  const left = startCol * metrics.cellWidth;
  const width = columnSpan * metrics.cellWidth;
  const top = row * metrics.cellHeight;
  context.strokeStyle = color;
  context.lineWidth = 1;

  if ((flags & FLAG_OVERLINE) !== 0) {
    context.beginPath();
    context.moveTo(left, top + 1.5);
    context.lineTo(left + width, top + 1.5);
    context.stroke();
  }
  if ((flags & FLAG_STRIKE) !== 0) {
    context.beginPath();
    context.moveTo(left, top + metrics.cellHeight * 0.52);
    context.lineTo(left + width, top + metrics.cellHeight * 0.52);
    context.stroke();
  }
  const underlineFlags =
    FLAG_UNDERLINE |
    FLAG_UNDERLINE_DOUBLE |
    FLAG_UNDERLINE_CURLY |
    FLAG_UNDERLINE_DOTTED |
    FLAG_UNDERLINE_DASHED;
  if ((flags & underlineFlags) === 0) return;

  const underlineY = top + metrics.cellHeight - 2;
  if ((flags & FLAG_UNDERLINE_DOTTED) !== 0) {
    context.setLineDash([1, 2]);
  } else if ((flags & FLAG_UNDERLINE_DASHED) !== 0) {
    context.setLineDash([3, 2]);
  }
  context.beginPath();
  context.moveTo(left, underlineY);
  context.lineTo(left + width, underlineY);
  context.stroke();
  context.setLineDash([]);
  if ((flags & FLAG_UNDERLINE_DOUBLE) !== 0) {
    context.beginPath();
    context.moveTo(left, underlineY - 2);
    context.lineTo(left + width, underlineY - 2);
    context.stroke();
  }
}

export function paintGrid(
  context: CanvasRenderingContext2D,
  snapshot: Snapshot,
  metrics: GridMetrics,
  forceFullDamage = false,
  hiddenRows = 0,
): void {
  context.textBaseline = "alphabetic";
  if ("fontKerning" in context) context.fontKerning = "none";
  const width = snapshot.cols * metrics.cellWidth;
  const defaultBackground = cssColor(DEFAULT_COLOR, snapshot.defaultBg);

  if (snapshot.fullDamage || forceFullDamage) {
    context.fillStyle = defaultBackground;
    context.fillRect(0, 0, width, snapshot.rows * metrics.cellHeight);
  }

  for (let row = hiddenRows; row < snapshot.rows; row += 1) {
    if (
      !snapshot.fullDamage &&
      !forceFullDamage &&
      (snapshot.rowFlags(row) & ROW_DIRTY) === 0
    ) {
      continue;
    }
    const top = row * metrics.cellHeight;
    context.fillStyle = defaultBackground;
    context.fillRect(0, top, width, metrics.cellHeight);

    const base = row * snapshot.cols;
    for (let col = 0; col < snapshot.cols; col += 1) {
      const index = base + col;
      const flags = snapshot.cellFlags(index);
      if ((flags & (FLAG_SPACER_HEAD | FLAG_SPACER_TAIL)) !== 0) continue;
      const codepoint = snapshot.cellCodepoint(index);
      const rawBackground = snapshot.cellBg(index);
      if (
        (codepoint === 0 || codepoint === 32) &&
        rawBackground === DEFAULT_COLOR &&
        flags === 0
      ) {
        continue;
      }
      const rawForeground = snapshot.cellFg(index);
      const columnSpan = (flags & FLAG_WIDE) !== 0 ? 2 : 1;
      const reversed = (flags & FLAG_REVERSE) !== 0;
      const foreground = reversed
        ? cssColor(rawBackground, snapshot.defaultBg)
        : cssColor(rawForeground, snapshot.defaultFg);
      const background = reversed
        ? cssColor(rawForeground, snapshot.defaultFg)
        : cssColor(rawBackground, snapshot.defaultBg);
      if (reversed || rawBackground !== DEFAULT_COLOR) {
        context.fillStyle = background;
        context.fillRect(
          col * metrics.cellWidth,
          top,
          columnSpan * metrics.cellWidth,
          metrics.cellHeight,
        );
      }
      if (codepoint !== 0 && (flags & FLAG_HIDDEN) === 0) {
        setRunFont(context, metrics, flags);
        context.fillStyle = foreground;
        context.globalAlpha = (flags & FLAG_DIM) !== 0 ? 0.65 : 1;
        context.fillText(
          snapshot.graphemeAt(index),
          col * metrics.cellWidth,
          top + metrics.baseline,
        );
        context.globalAlpha = 1;
        paintDecorations(
          context,
          col,
          columnSpan,
          flags,
          row,
          metrics,
          foreground,
        );
      }
    }
  }

  if (!snapshot.cursorVisible || snapshot.cursorY < hiddenRows) return;
  const cursorX = snapshot.cursorX * metrics.cellWidth;
  const cursorY = snapshot.cursorY * metrics.cellHeight;
  context.fillStyle = cssColor(DEFAULT_COLOR, snapshot.defaultFg);
  context.strokeStyle = context.fillStyle;
  switch (snapshot.cursorStyle) {
    case 1:
      context.fillRect(cursorX, cursorY, 2, metrics.cellHeight);
      break;
    case 2:
      context.fillRect(
        cursorX,
        cursorY + metrics.cellHeight - 2,
        metrics.cellWidth,
        2,
      );
      break;
    case 0: {
      context.fillRect(cursorX, cursorY, metrics.cellWidth, metrics.cellHeight);
      const index = snapshot.cursorY * snapshot.cols + snapshot.cursorX;
      const flags = snapshot.cellFlags(index);
      if ((flags & (FLAG_SPACER_HEAD | FLAG_SPACER_TAIL)) === 0) {
        const text = snapshot.graphemeAt(index);
        if (text !== "") {
          setRunFont(context, metrics, flags);
          context.fillStyle = cssColor(
            snapshot.cellBg(index),
            snapshot.defaultBg,
          );
          context.fillText(text, cursorX, cursorY + metrics.baseline);
        }
      }
      break;
    }
    case 3:
      context.lineWidth = 1;
      context.strokeRect(
        cursorX + 0.5,
        cursorY + 0.5,
        metrics.cellWidth - 1,
        metrics.cellHeight - 1,
      );
      break;
  }
}
