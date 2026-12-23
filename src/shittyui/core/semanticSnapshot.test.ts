// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  SemanticSnapshotDecodeError,
  mergeSemanticUpdate,
  completionChoices,
  completionOptions,
  decodeShittyUiSnapshot,
  formatCopyCommand,
  formatCopyOutput,
  formatCopyResult,
  liveEditingCommand,
  planCommandReuse,
  planCompletionInsertion,
  runningCommandOwnsTerminal,
  splitCommandAtCursor,
  UI_SNAPSHOT_VERSION,
  type ShittyUiSnapshot,
} from "./semanticSnapshot";

function snapshotWith(items: ShittyUiSnapshot["items"]): ShittyUiSnapshot {
  return {
    version: UI_SNAPSHOT_VERSION,
    revision: 1,
    integration: "active",
    items,
  };
}

describe("semantic snapshot contract", () => {
  it("accepts the mirrored version and rejects anything else", () => {
    const decoded = decodeShittyUiSnapshot({
      version: UI_SNAPSHOT_VERSION,
      revision: 3,
      integration: "active",
      items: [],
    });
    expect(decoded.revision).toBe(3);

    expect(() =>
      decodeShittyUiSnapshot({ version: 1, items: [], revision: 0 }),
    ).toThrow(SemanticSnapshotDecodeError);
    expect(() => decodeShittyUiSnapshot("nope")).toThrow(
      SemanticSnapshotDecodeError,
    );
    expect(() =>
      decodeShittyUiSnapshot({ version: UI_SNAPSHOT_VERSION, items: null }),
    ).toThrow(SemanticSnapshotDecodeError);
  });

  it("derives the live composer mirror from the editing item", () => {
    expect(
      liveEditingCommand(
        snapshotWith([
          {
            kind: "command",
            id: 1,
            phase: "completed",
            command: "ls",
            cursorOffset: null,
            output: [],
            workingDirectory: null,
            exitStatus: 0,
            commandTruncated: false,
            outputTruncated: false,
          },
          {
            kind: "command",
            id: 2,
            phase: "editing",
            command: "git st",
            cursorOffset: 6,
            output: [],
            workingDirectory: null,
            exitStatus: null,
            commandTruncated: false,
            outputTruncated: false,
          },
        ]),
      ),
    ).toBe("git st");
    expect(liveEditingCommand(null)).toBe("");
  });
});

describe("editing cursor presentation", () => {
  it("splits a Unicode command at its code-point cursor offset", () => {
    expect(splitCommandAtCursor("pŵd", 1)).toEqual({
      beforeCursor: "p",
      afterCursor: "ŵd",
    });
    expect(splitCommandAtCursor("héllo", 99)).toEqual({
      beforeCursor: "héllo",
      afterCursor: "",
    });
  });
});

describe("running application ownership", () => {
  it("detects a foreground command that owns the terminal", () => {
    expect(runningCommandOwnsTerminal(null)).toBe(false);
    expect(
      runningCommandOwnsTerminal(
        snapshotWith([
          {
            kind: "command",
            id: 1,
            phase: "editing",
            command: "pi",
            cursorOffset: 2,
            output: [],
            workingDirectory: null,
            exitStatus: null,
            commandTruncated: false,
            outputTruncated: false,
          },
        ]),
      ),
    ).toBe(false);
    expect(
      runningCommandOwnsTerminal(
        snapshotWith([
          {
            kind: "command",
            id: 1,
            phase: "running",
            command: "pi",
            cursorOffset: null,
            output: [],
            workingDirectory: null,
            exitStatus: null,
            commandTruncated: false,
            outputTruncated: false,
          },
        ]),
      ),
    ).toBe(true);
  });
});

describe("deterministic copy formatting", () => {
  it("copies command text verbatim including multiline and Unicode", () => {
    expect(formatCopyCommand("printf 'héllo 界'")).toBe("printf 'héllo 界'");
    expect(formatCopyCommand("first\nsecond")).toBe("first\nsecond");
  });

  it("copies output with blank lines, Unicode and truncation markers", () => {
    expect(formatCopyOutput(["héllo 界", "", "tail"])).toBe(
      "héllo 界\n\ntail\n",
    );
    expect(formatCopyOutput(["… output truncated …", "kept"])).toBe(
      "… output truncated …\nkept\n",
    );
    expect(formatCopyOutput([])).toBe("");
  });

  it("copies the complete result as command plus output block", () => {
    expect(formatCopyResult("git status", ["clean"])).toBe(
      "git status\nclean\n",
    );
    expect(formatCopyResult("true", [])).toBe("true\n");
    expect(formatCopyResult("printf 'a\nb'", ["a", "b"])).toBe(
      "printf 'a\nb'\na\nb\n",
    );
  });
});

describe("completion choices", () => {
  it("extracts individual column choices without exposing the truncation marker", () => {
    expect(
      completionChoices([
        "file1      file2  folder3/",
        "file with spaces",
        "file1",
        "… completion list truncated …",
      ]),
    ).toEqual(["file1", "file2", "folder3/", "file with spaces"]);
  });
});

describe("completion insertion planning", () => {
  const editing = {
    kind: "command" as const,
    id: 2,
    phase: "editing" as const,
    command: "cat ",
    cursorOffset: 4,
    output: ["file1  folder 3/"],
    workingDirectory: null,
    exitStatus: null,
    commandTruncated: false,
    outputTruncated: false,
  };

  it("bounds completion controls and blocks hidden or stale input", () => {
    const options = completionOptions([
      Array.from({ length: 300 }, (_, i) => String(i)).join("  "),
    ]);
    expect(options.choices).toHaveLength(256);
    expect(options.truncated).toBe(true);
    expect(
      planCompletionInsertion(
        { ...editing, output: ["bad\nname"] },
        "bad\nname",
      ),
    ).toBeNull();
    expect(
      planCommandReuse({ ...editing, phase: "running" }, "pwd"),
    ).toBeNull();
    for (const value of ["", "ls\r", "ls\n", "text\u001b", "x".repeat(65537)])
      expect(planCommandReuse(editing, value)).toBeNull();
  });

  it("appends after whitespace and never includes an execution action", () => {
    expect(planCompletionInsertion(editing, "file1")).toEqual({
      clearWord: false,
      text: "file1",
    });
  });

  it("replaces an incomplete path and escapes the selected filename", () => {
    expect(
      planCompletionInsertion(
        {
          ...editing,
          command: "cat dir/fo",
          cursorOffset: 10,
        },
        "folder 3/",
      ),
    ).toEqual({ clearWord: true, text: "dir/folder\\ 3/" });
  });

  it("rejects stale or unavailable completion choices", () => {
    expect(planCompletionInsertion(editing, "missing")).toBeNull();
    expect(planCompletionInsertion(null, "file1")).toBeNull();
  });
});

describe("command reuse planning", () => {
  it("rejects reuse unless the shell is currently editing", () => {
    expect(planCommandReuse(null, "git status")).toBeNull();
  });

  it("pastes without clearing an empty draft", () => {
    expect(
      planCommandReuse(
        {
          kind: "command",
          id: 2,
          phase: "editing",
          command: "",
          cursorOffset: 0,
          output: [],
          workingDirectory: null,
          exitStatus: null,
          commandTruncated: false,
          outputTruncated: false,
        },
        "git status",
      ),
    ).toEqual({ clearDraft: false, command: "git status" });
  });

  it("clears an existing draft before replacing it with reused text", () => {
    expect(
      planCommandReuse(
        {
          kind: "command",
          id: 2,
          phase: "editing",
          command: "half typed",
          cursorOffset: 10,
          output: [],
          workingDirectory: null,
          exitStatus: null,
          commandTruncated: false,
          outputTruncated: false,
        },
        "git status",
      ),
    ).toEqual({ clearDraft: true, command: "git status" });
  });
});

it("retains history in freeze order and requests resync for missing bases", () => {
  const items = [5, 3, 7].map((id) => ({
    kind: "shellOutput" as const,
    id,
    output: ["history"],
    outputTruncated: false,
  }));
  const base = snapshotWith(items);
  const update = { ...snapshotWith([]), retained: [3, 7] };
  const next = mergeSemanticUpdate(base, update);
  expect(next?.items).toEqual(items.slice(1));
  expect(next?.items[0]).toBe(items[1]);
  expect(mergeSemanticUpdate(null, update)).toBeNull();
  expect(mergeSemanticUpdate(base, { ...update, retained: [2, 7] })).toBeNull();
  expect(mergeSemanticUpdate(base, snapshotWith([]))?.items).toEqual([]);
});

it("rejects malformed or ambiguous feed updates from a host", () => {
  const item = {
    kind: "shellOutput" as const,
    id: 1,
    output: ["hello"],
    outputTruncated: false,
  };
  const base = snapshotWith([item]);
  for (const invalid of [
    { ...base, revision: -1 },
    { ...base, integration: "unknown" },
    { ...base, items: [item, item] },
    { ...base, items: [{ ...item, id: 1.5 }] },
    { ...base, items: [{ ...item, output: [null] }] },
    { ...base, items: [{ ...item, kind: "command" }] },
  ])
    expect(() => decodeShittyUiSnapshot(invalid)).toThrow(
      SemanticSnapshotDecodeError,
    );
  expect(mergeSemanticUpdate(base, { ...base, retained: [1, 1] })).toBeNull();
  expect(mergeSemanticUpdate(base, { ...base, revision: 0 })).toBeNull();
});
