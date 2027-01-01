import type { FeedItem } from "./semanticSnapshot.js";

export type ReadingMode = "following" | "inspecting" | "selecting";
export interface Anchor {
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

/** Case-insensitive, and equal for composed and decomposed accents. */
export function searchText(text: string) {
  return text.normalize("NFC").toLowerCase();
}

export type HistoryFilter = "all" | "failed" | "pinned";
export function historyMatches(
  items: FeedItem[],
  query: string,
  filter: HistoryFilter,
  pinned: ReadonlySet<number>,
) {
  const needle = searchText(query.trim());
  return items
    .flatMap((item) => {
      if (item.kind === "command" && item.phase !== "completed") return [];
      if (filter === "failed" && (item.kind !== "command" || !item.exitStatus))
        return [];
      if (filter === "pinned" && !pinned.has(item.id)) return [];
      const title = item.kind === "command" ? item.command : "Shell output";
      const inTitle = searchText(title).includes(needle);
      const matchingLines: { line: number; text: string }[] = [];
      if (needle) {
        item.output.forEach((text, line) => {
          if (searchText(text).includes(needle))
            matchingLines.push({ line, text });
        });
      }
      if (!inTitle && !matchingLines.length) return [];
      const line = inTitle ? -1 : matchingLines[0]!.line;
      return [
        {
          id: item.id,
          title,
          line,
          matchingLines,
          exitStatus: item.kind === "command" ? item.exitStatus : null,
          canStage: item.kind === "command" && !item.commandTruncated,
          preview: matchingLines[0]?.text ?? item.output.at(-1),
        },
      ];
    })
    .reverse();
}
