import { describe, expect, it } from "vitest";

import {
  FLAG_SPACER_TAIL,
  FLAG_WIDE,
  SnapshotDecodeError,
  decodeSnapshot,
  demoSnapshot,
} from "./snapshot";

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
});
