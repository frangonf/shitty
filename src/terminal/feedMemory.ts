import type { FeedItem } from "./semanticSnapshot";

export type ReadingMode = "following" | "inspecting" | "selecting";
interface Anchor {
  id: number;
  line: number | null;
  offset: number;
}

export class FeedMemory {
  mode: ReadingMode = "following";
  anchor: Anchor | null = null;
  collapsed: ReadonlyMap<number, boolean> = new Map();
  pinned: ReadonlySet<number> = new Set();
  revision: number | null = null;
  unread = false;
  position(mode: ReadingMode, anchor = this.anchor) {
    this.mode = mode;
    this.anchor = anchor;
  }
  remember(
    collapsed: ReadonlyMap<number, boolean>,
    pinned: ReadonlySet<number>,
    revision: number,
    unread: boolean,
    items: FeedItem[],
  ) {
    this.collapsed = collapsed;
    this.pinned = pinned;
    this.revision = revision;
    this.unread = unread;
    this.prune(items);
  }
  prune(items: FeedItem[]) {
    const ids = new Set(items.map((item) => item.id));
    this.collapsed = new Map([...this.collapsed].filter(([id]) => ids.has(id)));
    this.pinned = new Set([...this.pinned].filter((id) => ids.has(id)));
    if (this.anchor && !ids.has(this.anchor.id)) this.anchor = null;
  }
}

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
    line: visible ? low : null,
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

export type HistoryFilter = "all" | "failed" | "pinned";
export function historyMatches(
  items: FeedItem[],
  query: string,
  filter: HistoryFilter,
  pinned: ReadonlySet<number>,
) {
  const needle = query.trim().toLowerCase();
  return items
    .flatMap((item) => {
      if (item.kind === "command" && item.phase !== "completed") return [];
      if (filter === "failed" && (item.kind !== "command" || !item.exitStatus))
        return [];
      if (filter === "pinned" && !pinned.has(item.id)) return [];
      const title = item.kind === "command" ? item.command : "Shell output";
      const line = title.toLowerCase().includes(needle)
        ? -1
        : item.output.findIndex((row) => row.toLowerCase().includes(needle));
      if (line === -1 && !title.toLowerCase().includes(needle)) return [];
      return [
        {
          id: item.id,
          title,
          line,
          preview: line >= 0 ? item.output[line] : undefined,
        },
      ];
    })
    .reverse();
}
