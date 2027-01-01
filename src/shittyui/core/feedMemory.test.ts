// @vitest-environment node
import { it, expect } from "vitest";
import { FeedMemory, historyMatches } from "./feedMemory";
import type { FeedItem } from "./semanticSnapshot";
const items: FeedItem[] = [
  { kind: "shellOutput", id: 2, output: ["abc"], outputTruncated: false },
  {
    kind: "command",
    id: 1,
    command: "ls",
    phase: "completed",
    exitStatus: 2,
    output: ["missing file"],
    cursorOffset: null,
    workingDirectory: null,
    commandTruncated: false,
    outputTruncated: false,
  },
];
it("searches commands and output in feed order and expires pins on eviction", () => {
  const memory = new FeedMemory();
  memory.pinned = new Set([1]);
  expect(
    historyMatches(items, "FILE", "failed", memory.pinned)[0],
  ).toMatchObject({ id: 1, line: 0 });
  expect(
    historyMatches(items, "", "all", memory.pinned).map((hit) => hit.id),
  ).toEqual([1, 2]);
  expect(historyMatches(items, "ls", "pinned", memory.pinned)).toHaveLength(1);
  memory.prune(items.slice(0, 1));
  expect(memory.pinned.size).toBe(0);
});

it("keeps every matching logical line even when the title matches too", () => {
  const [hit] = historyMatches(
    [{ ...items[1]!, output: ["LS", "no", "ls", "ls"] }],
    " ls ",
    "all",
    new Set(),
  );
  expect(hit).toMatchObject({
    line: -1,
    matchingLines: [
      { line: 0, text: "LS" },
      { line: 2, text: "ls" },
      { line: 3, text: "ls" },
    ],
  });
  expect(historyMatches(items, "", "all", new Set())[0]?.matchingLines).toEqual(
    [],
  );
});

it("finds composed and decomposed accents alike and returns the original line", () => {
  const decomposed = "re\u0301sume\u0301.txt";
  const item = { ...items[1]!, output: ["other", decomposed] };
  for (const query of ["r\u00e9sum\u00e9", "RE\u0301SUME\u0301"])
    expect(historyMatches([item], query, "all", new Set())[0]).toMatchObject({
      line: 1,
      matchingLines: [{ line: 1, text: decomposed }],
    });
  expect(historyMatches([item], "resume", "all", new Set())).toEqual([]);
});
