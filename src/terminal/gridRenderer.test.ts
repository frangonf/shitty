import { describe, expect, it } from "vitest";

import { deriveRowRuns, fitGrid } from "./gridRenderer";
import { demoSnapshot } from "./snapshot";

describe("grid render model", () => {
  it("fits whole terminal cells without scaling the canvas", () => {
    expect(
      fitGrid(390, 600, {
        cellWidth: 9,
        cellHeight: 20,
        baseline: 15,
        fontSize: 16,
        fontFamily: "monospace",
      }),
    ).toEqual({ cols: 43, rows: 30 });
  });
  it("keeps grapheme clusters in one terminal column", () => {
    const snapshot = demoSnapshot();

    const runs = deriveRowRuns(snapshot, 9);

    expect(runs[0]).toMatchObject({ startCol: 2, columnSpan: 1, text: "é" });
  });

  it("renders a wide glyph across two columns and skips its spacer", () => {
    const snapshot = demoSnapshot();

    const runs = deriveRowRuns(snapshot, 10);

    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      startCol: 2,
      columnSpan: 2,
      text: "界",
    });
  });
});
