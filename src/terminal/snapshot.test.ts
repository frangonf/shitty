import { describe, expect, it } from "vitest";

import {
  CELL_LEN,
  FLAG_SPACER_TAIL,
  FLAG_WIDE,
  HEADER_LEN,
  MAGIC,
  ROW_LEN,
  SnapshotDecodeError,
  VERSION,
  decodeSnapshot,
  demoSnapshot,
} from "./snapshot";

function frameWithScroll(scrollY: number, scrollTotal: number): ArrayBuffer {
  const cols = 1;
  const rows = 1;
  const rowsOffset = HEADER_LEN + cols * rows * CELL_LEN;
  const extrasOffset = rowsOffset + rows * ROW_LEN;
  const bytes = new ArrayBuffer(extrasOffset + 4);
  const view = new DataView(bytes);
  const header = [
    MAGIC,
    VERSION,
    HEADER_LEN,
    0,
    0,
    cols,
    rows,
    0,
    0,
    0,
    0,
    0,
    0,
    scrollY,
    HEADER_LEN,
    rowsOffset,
    extrasOffset,
    4,
    CELL_LEN,
    ROW_LEN,
    scrollTotal,
    0,
    0,
    0,
  ];
  header.forEach((value, index) => view.setUint32(index * 4, value, true));
  return bytes;
}

describe("snapshot v1", () => {
  it("decodes sparse grapheme extras without per-cell objects", () => {
    const snapshot = demoSnapshot();
    const graphemeIndex = 9 * snapshot.cols + 2;

    expect(snapshot.sequence).toBe(0);
    expect(snapshot.graphemeAt(graphemeIndex)).toBe("é");
    expect(snapshot.cellFlags(graphemeIndex) & FLAG_WIDE).toBe(0);
  });

  it("exposes wide spacer metadata", () => {
    const snapshot = demoSnapshot();
    const wideIndex = 10 * snapshot.cols + 2;

    expect(snapshot.cellFlags(wideIndex) & FLAG_WIDE).toBe(FLAG_WIDE);
    expect(snapshot.cellFlags(wideIndex + 1) & FLAG_SPACER_TAIL).toBe(
      FLAG_SPACER_TAIL,
    );
  });

  it("rejects legacy frames", () => {
    const buffer = new ArrayBuffer(96);
    const view = new DataView(buffer);
    view.setUint32(0, 0x74696873, true);
    view.setUint32(4, 0, true);

    expect(() => decodeSnapshot(buffer)).toThrow(SnapshotDecodeError);
  });

  it("reads the live scroll bounds from the header", () => {
    expect(demoSnapshot().scrollTotal).toBe(20);
    expect(demoSnapshot().atBottom).toBe(true);

    const scrolled = decodeSnapshot(frameWithScroll(3, 30));
    expect(scrolled.scrollY).toBe(3);
    expect(scrolled.scrollTotal).toBe(30);
    expect(scrolled.atBottom).toBe(false);

    const bottom = decodeSnapshot(frameWithScroll(29, 30));
    expect(bottom.atBottom).toBe(true);
  });

  it("treats frames without a scroll total as live", () => {
    const legacy = decodeSnapshot(frameWithScroll(9, 0));
    expect(legacy.atBottom).toBe(true);
  });
});
