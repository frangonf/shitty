import { describe, expect, it } from "vitest";
import {
  excerpt,
  fileLimit,
  readResults,
  serializeResults,
} from "./portableResults";
import type { CommandItem } from "@shittyui/core";

const command: CommandItem = {
  id: 9,
  kind: "command",
  phase: "completed",
  command: "private-command",
  cursorOffset: null,
  output: ["one", "two 界"],
  workingDirectory: "/private",
  exitStatus: 2,
  commandTruncated: false,
  outputTruncated: true,
};
const item = excerpt(command);

describe("guest result files", () => {
  it("only keeps the reviewed text, label, truncation and status", () => {
    const source = serializeResults([
      item,
      { ...item, label: "Edited", text: "public" },
    ]);
    expect(source).not.toContain("private");
    expect(readResults(source)).toEqual([
      {
        label: "Result 9",
        text: "one\ntwo 界",
        exitStatus: 2,
        truncated: true,
      },
      { label: "Edited", text: "public", exitStatus: 2, truncated: true },
    ]);
  });
  it("refuses live, uncaptured and unknown outcomes", () => {
    expect(() => excerpt({ ...command, phase: "running" })).toThrow();
    expect(() => excerpt({ ...command, output: [] })).toThrow();
    expect(() => excerpt({ ...command, exitStatus: null })).toThrow();
  });
  it("rejects extra keys, invalid states, controls and version drift", () => {
    const source = serializeResults([item]);
    for (const result of [
      { ...item, command: "run" },
      { ...item, text: "\u001b[0m" },
      { ...item, text: "\u202eabc" },
      { ...item, exitStatus: -1 },
      { ...item, truncated: 0 },
      { ...item, label: "" },
      { ...item, label: "x".repeat(81) },
    ]) {
      expect(() =>
        readResults(
          JSON.stringify({ ...JSON.parse(source), results: [result] }),
        ),
      ).toThrow();
    }
    expect(() =>
      readResults(source.replace('"version":1', '"version":2')),
    ).toThrow();
    expect(() =>
      readResults(source.replace('{"format"', '{"__proto__":{},"format"')),
    ).toThrow();
  });
  it("shows hidden characters from captured output for review", () => {
    const captured = excerpt({
      ...command,
      output: ["a\u202eb\tc", "\u0007 d"],
    });
    expect(captured.text).toBe("a\ufffdb\tc\n\ufffd d");
    expect(readResults(serializeResults([captured]))).toEqual([captured]);
  });
  it("says which result to change and why", () => {
    const save =
      (...results: (typeof item)[]) =>
      () =>
        serializeResults(results);
    expect(save(item, { ...item, label: " " })).toThrow(
      "Enter a label in result 2.",
    );
    expect(save({ ...item, label: "a\u202e" })).toThrow(/control.*label/);
    expect(save({ ...item, text: " \n" })).toThrow(
      "Enter some text in result 1.",
    );
    expect(save({ ...item, text: "a\u202e" })).toThrow(/control.*text/);
    expect(save({ ...item, text: "a".repeat(65537) })).toThrow(/65536/);
    const large = { ...item, text: "a".repeat(65536) };
    expect(save(large, large, large, large)).toThrow(/257 KiB.*256 KiB/);
  });
  it("keeps exit codes above 255", () => {
    const result = { ...item, exitStatus: 3221225477 };
    expect(readResults(serializeResults([result]))).toEqual([result]);
  });
  it("bounds count, characters and encoded bytes", () => {
    expect(() => serializeResults([])).toThrow();
    expect(() =>
      serializeResults(Array.from({ length: 9 }, () => item)),
    ).toThrow();
    expect(() =>
      serializeResults([{ ...item, text: "a".repeat(65537) }]),
    ).toThrow();
    expect(() =>
      serializeResults(
        Array.from({ length: 2 }, () => ({
          ...item,
          text: "界".repeat(60000),
        })),
      ),
    ).toThrow();
    expect(() => readResults(" ".repeat(fileLimit + 1))).toThrow();
  });
});
