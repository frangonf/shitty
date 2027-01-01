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

function graphicsFrame(): ArrayBuffer {
  const grid = new Uint8Array(frameWithScroll(0, 1));
  const bytes = new Uint8Array(grid.length + 72);
  bytes.set(grid);
  const view = new DataView(bytes.buffer);
  view.setUint32(84, 1, true);
  view.setUint32(88, 8, true);
  view.setUint32(92, 16, true);
  // ID, 64-bit generation, asset size, layer, z, grid origin, pixel offsets,
  // destination size, source crop and Kitty placement ID.
  [7, 1, 0x200000, 2, 1, 1, -3, 0, -1, 2, 3, 8, 24, 1, 0, 1, 1, 4].forEach(
    (value, i) => view.setUint32(grid.length + i * 4, value, true),
  );
  return bytes.buffer;
}

describe("image placement records", () => {
  it("accepts existing text frames but rejects images presented as version one", () => {
    const text = frameWithScroll(0, 1);
    new DataView(text).setUint32(4, 1, true);
    expect(decodeSnapshot(text).images).toEqual([]);
    const image = graphicsFrame();
    new DataView(image).setUint32(4, 1, true);
    expect(() => decodeSnapshot(image)).toThrow(SnapshotDecodeError);
  });

  it("preserves generations beyond Number precision, clipping and signed viewport coordinates", () => {
    const snapshot = decodeSnapshot(graphicsFrame());
    expect([snapshot.cellWidth, snapshot.cellHeight]).toEqual([8, 16]);
    expect(snapshot.images).toEqual([
      {
        id: 7,
        generation: "9007199254740993",
        width: 2,
        height: 1,
        layer: 1,
        z: -3,
        col: 0,
        row: -1,
        offsetX: 2,
        offsetY: 3,
        pixelWidth: 8,
        pixelHeight: 24,
        sourceX: 1,
        sourceY: 0,
        sourceWidth: 1,
        sourceHeight: 1,
        placementId: 4,
      },
    ]);
  });

  it("rejects malformed or oversized graphics before rendering", () => {
    const start = graphicsFrame().byteLength - 72;
    for (const [offset, value] of [
      [84, 0xffffffff],
      [88, 0],
      [start + 12, 0xffffffff],
      [start + 20, 3],
      [start + 60, 2],
    ] as const) {
      const buffer = graphicsFrame();
      new DataView(buffer).setUint32(offset, value, true);
      expect(() => decodeSnapshot(buffer)).toThrow(SnapshotDecodeError);
    }
    expect(() => decodeSnapshot(graphicsFrame().slice(0, -1))).toThrow(
      SnapshotDecodeError,
    );
  });
});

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
