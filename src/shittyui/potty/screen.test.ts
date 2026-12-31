// @vitest-environment node
import { it, expect } from "vitest";
import { projectScreen } from "./screen";
import type { Snapshot } from "@potty/session";
import { FLAG_BOLD, FLAG_REVERSE } from "../../terminal/snapshot";
const frame: Snapshot = {
  visibleLines: [{ row: 1, text: "hidden text" }],
  cols: 12,
  rows: 4,
  isAltScreen: false,
  cursorRow: 1,
  cursorCol: 3,
  cursorVisible: true,
  cells: [
    { row: 0, col: 1, width: 1, text: "a", bold: true, foreground: "#ff9900" },
    { row: 0, col: 2, width: 1, text: "b", bold: true, foreground: "#ff9900" },
    { row: 0, col: 5, width: 2, text: "界", inverse: true },
    { row: 0, col: 6, width: 0, text: "" },
    { row: 0, col: 7, width: 1, text: "c" },
    { row: 1, col: 0, width: 1, text: "x", invisible: true },
    { row: 2, col: 3, width: 1, text: "!" },
  ],
};
it("preserves sparse cell positions, styled runs and wide glyphs", () => {
  const view = projectScreen(frame, 1);
  expect(view.rows[0]!.runs).toMatchObject([
    { startCol: 1, columnSpan: 2, flags: FLAG_BOLD, text: "ab", fg: 0xff9900 },
    { startCol: 3, columnSpan: 2, flags: 0, text: "  " },
    { startCol: 5, columnSpan: 2, flags: FLAG_REVERSE },
    { startCol: 7 },
  ]);
  expect(view.cursor).toMatchObject({ row: 1, col: 3 });
  expect(JSON.stringify(view)).not.toContain("hidden text");
  expect(JSON.stringify(view)).not.toContain('"x"');
});
it("replaces erased content, preserves alternate screen geometry", () => {
  const view = projectScreen(
    { ...frame, isAltScreen: true, cursorVisible: false },
    2,
  );
  expect(view.cursor).toBeNull();
  expect(view.rows).toHaveLength(4);
  expect(view.cols).toBe(12);
  expect(
    projectScreen({ ...frame, cells: [] }, 3).rows.every(
      (row) => !row.runs.length,
    ),
  ).toBe(true);
});
