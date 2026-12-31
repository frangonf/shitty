import { describe, expect, it } from "vitest";

import { deriveRowRuns, fitGrid, measureGridMetrics } from "./gridRenderer";
import { demoSnapshot } from "./snapshot";

describe("grid render model", () => {
  it("leaves room for accents and descenders without changing the column width", () => {
    const context = {
      measureText: (text: string) =>
        text.includes("É") && text.includes("g")
          ? {
              width: 36,
              actualBoundingBoxAscent: 15,
              actualBoundingBoxDescent: 4,
            }
          : {
              width: 90,
              actualBoundingBoxAscent: 11,
              actualBoundingBoxDescent: 0,
            },
    } as CanvasRenderingContext2D;
    const { baseline, cellWidth, cellHeight } = measureGridMetrics(
      context,
      16,
      "monospace",
    );
    expect(cellWidth).toBe(9);
    expect(baseline - 15).toBeGreaterThanOrEqual(1);
    expect(cellHeight - baseline - 4).toBeGreaterThanOrEqual(1);
  });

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
  it("derives fewer rows from the canvas height exposed above the IME", () => {
    const metrics = {
      cellWidth: 9,
      cellHeight: 20,
      baseline: 15,
      fontSize: 16,
      fontFamily: "monospace",
    };

    expect(fitGrid(390, 600, metrics).rows).toBe(30);
    expect(fitGrid(390, 400, metrics).rows).toBe(20);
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
