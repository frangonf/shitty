// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  parseResultPlugin,
  projectResult,
  ResultPluginError,
  TaskFeed,
} from "./index";

const spec = {
  version: 1,
  id: "counts",
  name: "Counts",
  input: "jsonl",
  view: "bars",
  columns: [
    { key: "path", label: "Path" },
    { key: "count", label: "Count" },
  ],
};
const bars = parseResultPlugin(JSON.stringify(spec));
const tsv = parseResultPlugin(
  JSON.stringify({
    ...spec,
    input: "tsv",
    columns: [
      { key: 1, label: "Path" },
      { key: 0, label: "Count" },
    ],
  }),
);

describe("declarative result views", () => {
  it("maps any host-owned completed CLI task by literal field without changing its output", () => {
    const tasks = new TaskFeed({ session: "local", epoch: "one" });
    const started = tasks.start("inventory --json-lines");
    const rows = [
      JSON.stringify({ path: "界", count: 0 }),
      JSON.stringify({ path: "a.b", count: 7 }),
    ];
    const done = tasks.finish(started.items[0]!.id, {
      stdout: rows.join("\n"),
      stderr: "",
      exitCode: 0,
      durationMs: 3,
      signal: null,
    });
    const result = done.items[0]!;
    expect(projectResult(bars, result.output, result.outputTruncated)).toEqual({
      maximum: 7,
      rows: [
        { cells: ["界", "0"], value: 0 },
        { cells: ["a.b", "7"], value: 7 },
      ],
    });
    expect(result.output).toEqual(rows);
    expect(Object.isFrozen(bars.columns[0])).toBe(true);
    expect(Object.isFrozen(bars.columns)).toBe(true);
    expect(Object.isFrozen(bars)).toBe(true);
  });
  it("projects pretty JSON arrays and reordered TSV fields", () => {
    const table = parseResultPlugin(
      JSON.stringify({ ...spec, input: "json", view: "table" }),
    );
    expect(
      projectResult(
        table,
        ["[", JSON.stringify({ path: "a", count: false }), "]"],
        false,
      ).rows[0],
    ).toEqual({ cells: ["a", "false"], value: null });
    expect(projectResult(tsv, ["5\titem", "7\tb"], false).maximum).toBe(7);
    expect(projectResult(tsv, ["0\tzero"], false).maximum).toBe(0);
  });
  it.each([
    { version: 2 },
    { id: "bad/id" },
    { name: "A\u202eB" },
    { input: "html" },
    { view: "script" },
    { command: "ignored" },
    { permissions: ["network"] },
    { url: "https://example.invalid" },
    { columns: [] },
    { columns: [{ key: "x", label: "label", script: "foo" }, spec.columns[1]] },
    { columns: [spec.columns[0], spec.columns[0]] },
    { columns: [{ key: "constructor", label: "bad" }, spec.columns[1]] },
    { input: "tsv" },
    { columns: Array(9).fill(spec.columns[0]) },
  ])("rejects unknown capabilities and invalid fields %#", (extra) => {
    expect(() =>
      parseResultPlugin(JSON.stringify({ ...spec, ...extra })),
    ).toThrow(ResultPluginError);
  });
  it("bounds definitions and every data dimension, with no partial charts", () => {
    for (const text of ["{", " ".repeat(4097)])
      expect(() => parseResultPlugin(text)).toThrow(ResultPluginError);
    expect(() => projectResult(tsv, ["1\tx"], true)).toThrow(ResultPluginError);
    for (const lines of [
      [],
      Array(101).fill("1\tx"),
      ["1\t" + "x".repeat(513)],
      ["1\tx\t" + "x".repeat(65536)],
      Array(40).fill("1\t" + "x".repeat(500)),
      ["1\tx", "no amount"],
      ["-1\tx"],
      ["Infinity\tx"],
      ["\tx"],
      ["0x12\tx"],
    ]) {
      expect(() => projectResult(tsv, lines, false)).toThrow(ResultPluginError);
    }
    for (const line of [
      "bad",
      "{}",
      "[]",
      '{"path":"x","count":null}',
      '{"path":{},"count":23}',
      '{"path":"x","count":1e309}',
    ]) {
      expect(() => projectResult(bars, [line], false)).toThrow(
        ResultPluginError,
      );
    }
  });
});
