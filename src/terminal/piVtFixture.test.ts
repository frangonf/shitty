/// <reference types="node" />

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  FLAG_BOLD,
  FLAG_ITALIC,
  FLAG_SPACER_TAIL,
  FLAG_WIDE,
  decodeSnapshot,
  type Snapshot,
} from "./snapshot";

function loadPiSnapshot(): Snapshot {
  const path = resolve(
    process.cwd(),
    "test-fixtures/vt/pi-regular.snapshot-v1.bin",
  );
  const bytes = readFileSync(path);
  return decodeSnapshot(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
}

function rowText(snapshot: Snapshot, row: number): string {
  let text = "";
  for (let col = 0; col < snapshot.cols; col += 1) {
    text += snapshot.graphemeAt(row * snapshot.cols + col);
  }
  return text.trimEnd();
}

describe("regular-mode Pi VT fixture", () => {
  it("decodes the Ghostty frame used by renderer tests", () => {
    const snapshot = loadPiSnapshot();

    expect([snapshot.cols, snapshot.rows]).toEqual([32, 8]);
    expect(snapshot.altScreen).toBe(false);
    expect(snapshot.mouseTracking).toBe(false);
    expect([snapshot.cursorX, snapshot.cursorY]).toEqual([7, 4]);
    expect(snapshot.scrollY).toBeGreaterThan(0);
    expect(rowText(snapshot, 0)).toBe("Pi regular");
    expect(rowText(snapshot, 1)).toBe("assistant: ready");
    expect(rowText(snapshot, 2)).toBe("tool: tests passed");
    expect(rowText(snapshot, 3)).toBe("wide: 界");
    expect(rowText(snapshot, 4)).toBe("> draft text");
    expect(rowText(snapshot, 5)).toBe("status: working");
    expect(snapshot.cellFlags(0) & FLAG_BOLD).toBe(FLAG_BOLD);
    expect(snapshot.cellFlags(5 * snapshot.cols) & FLAG_ITALIC).toBe(
      FLAG_ITALIC,
    );
    const wide = 3 * snapshot.cols + 6;
    expect(snapshot.cellFlags(wide) & FLAG_WIDE).toBe(FLAG_WIDE);
    expect(snapshot.cellFlags(wide + 1) & FLAG_SPACER_TAIL).toBe(
      FLAG_SPACER_TAIL,
    );
  });
});
