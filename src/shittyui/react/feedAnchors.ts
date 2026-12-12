import type { Anchor } from "@shittyui/core";

// Store logical locations only. A new WebView never receives the old transcript.
export function readAnchor(node: HTMLElement): Anchor | null {
  const top = node.getBoundingClientRect().top;
  const item = Array.from(
    node.querySelectorAll<HTMLElement>("[data-feed-item]"),
  ).find((el) => el.getBoundingClientRect().bottom > top);
  if (!item) return null;
  const lines = item.querySelectorAll<HTMLElement>("[data-output-line]");
  let low = 0,
    high = lines.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (lines[mid]!.getBoundingClientRect().bottom <= top) low = mid + 1;
    else high = mid;
  }
  const line = lines[low];
  const visible = line && line.getBoundingClientRect().top <= top ? line : null;
  return {
    id: Number(item.dataset.feedItem),
    line: visible ? Number(visible.dataset.outputLine) : null,
    offset: (visible ?? item).getBoundingClientRect().top - top,
  };
}

export function restoreAnchor(node: HTMLElement, anchor: Anchor | null) {
  if (!anchor) return;
  const item = node.querySelector<HTMLElement>(
    `[data-feed-item="${anchor.id}"]`,
  );
  if (!item) return;
  const target =
    anchor.line === null
      ? item
      : (item.querySelector<HTMLElement>(
          `[data-output-line="${anchor.line}"]`,
        ) ?? item);
  node.scrollTop +=
    target.getBoundingClientRect().top -
    node.getBoundingClientRect().top -
    anchor.offset;
}
