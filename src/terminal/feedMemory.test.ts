import { it, expect } from "vitest";
import {
  FeedMemory,
  historyMatches,
  readAnchor,
  restoreAnchor,
} from "./feedMemory";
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
it("restores the same output line when content above it reflows", () => {
  const node = document.createElement("div");
  node.innerHTML =
    '<article data-feed-item="3"><div data-output-line="0"></div></article>';
  const article = node.querySelector("article")!,
    line = node.querySelector("div")!;
  article.getBoundingClientRect = () => new DOMRect(0, -50, 300, 120);
  line.getBoundingClientRect = () => new DOMRect(0, -5, 300, 30);
  const anchor = readAnchor(node);
  expect(anchor).toEqual({ id: 3, line: 0, offset: -5 });
  line.getBoundingClientRect = () => new DOMRect(0, 45, 300, 30);
  restoreAnchor(node, anchor);
  expect(node.scrollTop).toBe(50);
});
