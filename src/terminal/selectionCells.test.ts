import { describe, expect, it } from "vitest";

import { cellAt, cellRange, selectedText } from "./selectionCells";
import {
  demoSnapshot,
  FLAG_HIDDEN,
  FLAG_SPACER_HEAD,
  FLAG_SPACER_TAIL,
  FLAG_WIDE,
  ROW_WRAPPED,
  ROW_WRAP_CONTINUATION,
} from "./snapshot";

describe("classic terminal selection", () => {
  it("maps scaled pointer positions to cells and clamps drags outside the viewport", () => {
    const frame = demoSnapshot();
    const rect = new DOMRect(10, 20, frame.cols * 7.5, frame.rows * 15);
    expect(cellAt(frame, rect, 24, 35)).toBe(frame.cols + 1);
    expect(cellAt(frame, rect, -2, 0)).toBe(0);
    expect(cellAt(frame, rect, 800, 900)).toBe(frame.rows * frame.cols - 1);
  });

  it("copies whole graphemes and expands a reverse selection touching half a wide cell", () => {
    const frame = demoSnapshot();
    const accent = frame.cols * 9 + 2;
    const wide = frame.cols * 10 + 2;
    expect(selectedText(frame, cellRange(frame, accent, accent))).toBe(
      "e\u0301",
    );
    for (const cell of [wide, wide + 1]) {
      const range = cellRange(frame, cell, cell);
      expect(range).toEqual({ start: wide, end: wide + 1 });
      expect(selectedText(frame, range)).toBe("界");
    }
    expect(selectedText(frame, cellRange(frame, wide + 1, accent))).toBe(
      "e\u0301 Unicode ready\n  界",
    );
  });

  it("joins soft wraps, omits wide spacers, and preserves real line breaks and indentation", () => {
    const cells = Array.from(["ab ", "cd ", "界 !", "   ", " xy"].join(""));
    const grid = {
      cols: 3,
      rows: 5,
      rowFlags: (row: number) =>
        [ROW_WRAPPED, 0, ROW_WRAP_CONTINUATION][row] ?? 0,
      cellFlags: (index: number) =>
        [0, 0, 0, 0, 0, FLAG_SPACER_HEAD, FLAG_WIDE, FLAG_SPACER_TAIL][index] ??
        0,
      graphemeAt: (index: number) => cells[index]!,
    };
    expect(selectedText(grid, cellRange(grid, 0, 14))).toBe("ab cd界!\n\n xy");
  });

  it("does not copy concealed characters or terminal padding", () => {
    const grid = {
      cols: 4,
      rows: 2,
      rowFlags: () => 0,
      cellFlags: (index: number) => (index === 1 ? FLAG_HIDDEN : 0),
      graphemeAt: (index: number) => ["x", "secret", "y"][index] ?? "",
    };
    expect(selectedText(grid, cellRange(grid, 0, 7))).toBe("x y");
    expect(selectedText(grid, cellRange(grid, 1, 1))).toBe("");
  });
});
