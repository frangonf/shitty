/// <reference types="node" />

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  afterPrompt,
  deriveLiveVtModel,
  findLiveSurfaceStartRow,
  populatedLiveRowCount,
  reflowLiveVtLines,
  trimLiveVtModelToCursor,
  type LiveVtModel,
} from "./liveVtModel";
import {
  FLAG_BOLD,
  FLAG_ITALIC,
  FLAG_WIDE,
  ROW_PROMPT,
  ROW_WRAP_CONTINUATION,
  decodeSnapshot,
} from "./snapshot";

function loadPiSnapshot() {
  const bytes = readFileSync(
    resolve(process.cwd(), "test-fixtures/vt/pi-regular.snapshot-v1.bin"),
  );
  return decodeSnapshot(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
}

function modelWithRows(
  rows: Array<{ text: string; wrapContinuation?: boolean; bg?: number }>,
): LiveVtModel {
  return {
    sequence: 1,
    altScreen: false,
    cols: 40,
    startRow: 0,
    rows: rows.map((row, index) => ({
      sourceRow: index,
      wrapContinuation: row.wrapContinuation ?? false,
      runs:
        row.text === ""
          ? []
          : [
              {
                startCol: 0,
                columnSpan: row.text.length,
                text: row.text,
                fg: 0xf0f0f0,
                bg: row.bg ?? 0,
                flags: 0,
              },
            ],
    })),
    cursor: null,
    defaultFg: 0xf0f0f0,
    defaultBg: 0,
    cellCount: 0,
    runCount: 0,
  };
}

describe("reflowed live lines", () => {
  it("keeps every terminal row on its own line", () => {
    const lines = reflowLiveVtLines(
      modelWithRows([
        { text: "hello " },
        { text: "world", wrapContinuation: true },
        { text: "next" },
      ]),
    );

    expect(lines).toHaveLength(3);
    expect(lines[0]?.segments.map((segment) => segment.text).join("")).toBe(
      "hello ",
    );
    expect(lines[1]?.segments.map((segment) => segment.text).join("")).toBe(
      "world",
    );
  });

  it("keeps blank rows as spacing and styles every segment", () => {
    const lines = reflowLiveVtLines(
      modelWithRows([
        { text: "prompt", bg: 0x222222 },
        { text: "" },
        { text: "answer" },
      ]),
    );

    expect(lines).toHaveLength(3);
    expect(lines[0]?.segments[0]).toMatchObject({
      text: "prompt",
      bg: 0x222222,
    });
    expect(lines[1]?.segments).toHaveLength(0);
    expect(lines[2]?.segments[0]?.text).toBe("answer");
  });
});

describe("live VT HTML model", () => {
  it("keeps the whole screen when an agent TUI flags its editor row as a prompt", () => {
    const snapshot = loadPiSnapshot();
    const rowFlags = snapshot.rowFlags.bind(snapshot);
    Object.defineProperty(snapshot, "rowFlags", {
      value: (row: number) =>
        row === 2 ? rowFlags(row) | ROW_PROMPT : rowFlags(row),
    });

    const cut = deriveLiveVtModel(snapshot);
    expect(cut.startRow).toBe(3);
    expect(cut.rows.length).toBeLessThan(8);

    const full = deriveLiveVtModel(snapshot, { fullScreen: true });
    expect(full.startRow).toBe(0);
    expect(full.rows).toHaveLength(8);
    expect(full.rows[0]?.runs.map((run) => run.text).join("")).toContain(
      "Pi regular",
    );
  });

  it("groups the regular Pi fixture into styled terminal runs", () => {
    const model = deriveLiveVtModel(loadPiSnapshot());

    expect(model.startRow).toBe(0);
    expect(model.rows).toHaveLength(8);
    expect(model.cellCount).toBe(32 * 8);
    expect(model.runCount).toBeLessThan(model.cellCount);
    expect(model.rows[0]?.runs).toContainEqual(
      expect.objectContaining({
        startCol: 0,
        columnSpan: 10,
        text: "Pi regular",
      }),
    );
    expect((model.rows[0]?.runs[0]?.flags ?? 0) & FLAG_BOLD).toBe(FLAG_BOLD);
    expect(model.rows[1]?.runs.map((run) => run.text).join("")).toContain(
      "assistant: ready",
    );
    expect(model.rows[1]?.runs.map((run) => run.text).join("")).not.toContain(
      "obsolete",
    );
    expect(model.rows[3]?.runs).toContainEqual(
      expect.objectContaining({ text: "界", columnSpan: 2 }),
    );
    expect(
      (model.rows[3]?.runs.find((run) => run.text === "界")?.flags ?? 0) &
        FLAG_WIDE,
    ).toBe(FLAG_WIDE);
    expect((model.rows[5]?.runs[0]?.flags ?? 0) & FLAG_ITALIC).toBe(
      FLAG_ITALIC,
    );
    expect(model.cursor).toEqual({
      col: 7,
      row: 4,
      style: 0,
      text: " ",
    });
  });

  it("isolates the mutable cursor region from reflowable output", () => {
    const model = trimLiveVtModelToCursor(deriveLiveVtModel(loadPiSnapshot()));

    expect(model.startRow).toBe(4);
    expect(model.rows).toHaveLength(4);
    expect(model.cursor?.row).toBe(0);
    expect(model.cellCount).toBe(32 * 4);
    expect(populatedLiveRowCount(model)).toBe(3);
    expect(model.rows[0]?.runs.map((run) => run.text).join("")).toContain(
      "> draft text",
    );
    expect(model.rows[1]?.runs.map((run) => run.text).join("")).toContain(
      "status: working",
    );
  });

  it("does not count a blank cursor row as reflowable output", () => {
    const model = trimLiveVtModelToCursor(deriveLiveVtModel(loadPiSnapshot()));
    const blankCursor = {
      ...model,
      rows: [
        {
          sourceRow: model.rows[0]!.sourceRow,
          wrapContinuation: false,
          runs: [],
        },
        {
          sourceRow: model.rows[0]!.sourceRow + 1,
          wrapContinuation: false,
          runs: [],
        },
      ],
    };

    expect(populatedLiveRowCount(blankCursor)).toBe(0);
  });

  it("counts internal blank lines but ignores unused trailing rows", () => {
    const model = trimLiveVtModelToCursor(deriveLiveVtModel(loadPiSnapshot()));
    const internalBlank = {
      ...model,
      rows: [
        model.rows[0]!,
        { sourceRow: 5, wrapContinuation: false, runs: [] },
        model.rows[1]!,
      ],
    };
    const trailingBlank = {
      ...model,
      rows: [
        ...model.rows,
        { sourceRow: 8, wrapContinuation: false, runs: [] },
      ],
    };

    expect(populatedLiveRowCount(internalBlank)).toBe(3);
    expect(populatedLiveRowCount(trailingBlank)).toBe(3);
  });

  it("starts after the latest prompt and its wrapped command rows", () => {
    const rowFlags = [
      0,
      ROW_PROMPT,
      ROW_WRAP_CONTINUATION,
      ROW_WRAP_CONTINUATION,
      0,
    ];

    expect(
      findLiveSurfaceStartRow({
        rows: rowFlags.length,
        rowFlags: (row) => rowFlags[row] ?? 0,
      }),
    ).toBe(4);
  });

  it("keeps one live row when a command starts at the viewport bottom", () => {
    expect(
      findLiveSurfaceStartRow({
        rows: 3,
        rowFlags: (row) => (row === 2 ? ROW_PROMPT : 0),
      }),
    ).toBe(2);
  });

  it("uses the full viewport when the running prompt has scrolled away", () => {
    expect(findLiveSurfaceStartRow({ rows: 4, rowFlags: () => 0 })).toBe(0);
  });
});

it("shares grouped rows across whole-screen and prompt-cut views", () => {
  const full = deriveLiveVtModel(loadPiSnapshot(), { fullScreen: true });
  expect(afterPrompt(full, 0)).toBe(full);
  const cut = afterPrompt(full, 2);
  expect(cut.rows[0]).toBe(full.rows[2]);
  expect(cut.cursor?.row).toBe(full.cursor!.row - 2);
  expect(afterPrompt(full, 5).cursor).toBeNull();
});
