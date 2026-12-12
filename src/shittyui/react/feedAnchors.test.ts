import { it, expect } from "vitest";
import { readAnchor, restoreAnchor } from "./feedAnchors";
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
