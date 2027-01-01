import { useState, useMemo, useDeferredValue } from "react";
import { historyMatches, searchText, type HistoryFilter } from "@shittyui/core";
import type { FeedItem } from "@shittyui/core";

const PAGE_SIZE = 12;

function excerpt(text: string, query: string) {
  const shown = text.normalize("NFC");
  const folded = searchText(text);
  const index = folded.indexOf(searchText(query.trim()));
  // Some capitals grow when lowered, so an index into one is wrong in the other.
  if (index <= 12 || folded.length !== shown.length) return text;
  const start = index - 8;
  const splitPair = (shown.charCodeAt(start) & 0xfc00) === 0xdc00;
  return "…" + shown.slice(start - Number(splitPair));
}

export function History({
  initialFilter = "all",
  initialQuery = "",
  onQueryChange,
  items,
  pinned,
  onOpen,
  onStage,
  onClose,
  onPin,
}: {
  initialFilter?: HistoryFilter;
  initialQuery?: string;
  onQueryChange?: (query: string) => void;
  items: FeedItem[];
  pinned: ReadonlySet<number>;
  onOpen: (id: number, line: number) => void;
  onStage?: ((command: string) => void) | undefined;
  onClose: () => void;
  onPin: (id: number) => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [filter, setFilter] = useState<HistoryFilter>(initialFilter);
  const [expanded, setExpanded] = useState<{
    id: number;
    start: number;
  } | null>(null);
  const needle = useDeferredValue(query);
  const hits = useMemo(
    () => historyMatches(items, needle, filter, pinned),
    [items, needle, filter, pinned],
  );
  return (
    <section
      aria-label="Command history"
      className="absolute inset-0 z-10 flex min-h-0 flex-col gap-2 bg-zinc-950 p-3"
    >
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">History · {hits.length}</h2>
        <button type="button" className="min-h-11 px-2" onClick={onClose}>
          Close
        </button>
      </div>
      <input
        autoFocus
        type="search"
        className="min-h-11 rounded-lg border border-zinc-700 bg-zinc-900 px-3"
        aria-label="Search commands and output"
        placeholder="Search commands and output"
        value={query}
        maxLength={512}
        onChange={(event) => {
          setQuery(event.target.value);
          onQueryChange?.(event.target.value);
          setExpanded(null);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          // A fast submit can arrive before the deferred results have painted.
          const value = event.currentTarget.value;
          const first =
            value === needle
              ? hits[0]
              : historyMatches(items, value, filter, pinned)[0];
          if (first) onOpen(first.id, first.line);
        }}
      />
      <div className="flex gap-2">
        {(["all", "failed", "pinned"] as const).map((f) => (
          <button
            type="button"
            key={f}
            className="min-h-10 rounded-full border border-zinc-700 px-4 text-sm capitalize aria-pressed:border-amber-500 aria-pressed:text-amber-400"
            aria-pressed={filter === f}
            onClick={() => {
              setFilter(f);
              setExpanded(null);
            }}
          >
            {f}
          </button>
        ))}
      </div>
      <div className="min-h-0 divide-y divide-zinc-800 overflow-y-auto">
        {hits.length === 0 && (
          <p className="p-3 text-zinc-400">No matching results</p>
        )}
        {hits.map((hit) => {
          const showing = expanded?.id === hit.id;
          const start = showing ? expanded.start : 0;
          const count = hit.matchingLines.length;
          return (
            <div key={hit.id} className="py-1">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="min-h-14 min-w-0 flex-1 text-left"
                  onClick={() => onOpen(hit.id, hit.line)}
                >
                  <span className="flex items-center gap-2 text-sm">
                    <span className="terminal-font min-w-0 flex-1 truncate">
                      {excerpt(hit.title, needle)}
                    </span>
                    {!!hit.exitStatus && (
                      <span className="shrink-0 rounded bg-red-950 px-1.5 py-0.5 text-xs text-red-300">
                        exit {hit.exitStatus}
                      </span>
                    )}
                  </span>
                  {hit.preview && (
                    <span className="block truncate text-xs text-zinc-400">
                      {excerpt(hit.preview, needle)}
                    </span>
                  )}
                </button>
                {onStage && hit.canStage && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onStage(hit.title);
                    }}
                    className="min-h-11 rounded px-2 text-sm text-amber-400 hover:bg-zinc-800"
                  >
                    Edit
                  </button>
                )}
                <button
                  type="button"
                  className="size-11 text-xl text-amber-400"
                  aria-label={
                    pinned.has(hit.id) ? "Unpin result" : "Pin result"
                  }
                  aria-pressed={pinned.has(hit.id)}
                  onClick={() => onPin(hit.id)}
                >
                  {pinned.has(hit.id) ? "★" : "☆"}
                </button>
              </div>
              {(count > 1 || (hit.line === -1 && count === 1)) && (
                <button
                  type="button"
                  aria-expanded={showing}
                  className="min-h-11 text-sm text-amber-400"
                  onClick={() =>
                    setExpanded(showing ? null : { id: hit.id, start: 0 })
                  }
                >
                  {showing
                    ? "Hide matching lines"
                    : count === 1
                      ? "1 matching line"
                      : count + " matching lines"}
                </button>
              )}
              {showing && (
                <div className="grid min-w-0 gap-1">
                  {count > PAGE_SIZE && (
                    <div className="flex items-center justify-between text-xs">
                      <button
                        type="button"
                        className="min-h-11 px-2 disabled:opacity-50"
                        disabled={!start}
                        onClick={() =>
                          setExpanded({ id: hit.id, start: start - PAGE_SIZE })
                        }
                      >
                        Previous
                      </button>
                      <span role="status">
                        {start + 1}–{Math.min(count, start + PAGE_SIZE)} of{" "}
                        {count}
                      </span>
                      <button
                        type="button"
                        className="min-h-11 px-2 disabled:opacity-50"
                        disabled={start + PAGE_SIZE >= count}
                        onClick={() =>
                          setExpanded({ id: hit.id, start: start + PAGE_SIZE })
                        }
                      >
                        Next
                      </button>
                    </div>
                  )}
                  {hit.matchingLines
                    .slice(start, start + PAGE_SIZE)
                    .map(({ line, text }) => (
                      <button
                        type="button"
                        key={line}
                        className="flex min-h-11 min-w-0 items-center gap-2 rounded bg-zinc-900 px-2 text-left text-xs"
                        onClick={() => onOpen(hit.id, line)}
                      >
                        <span className="shrink-0 text-amber-400">
                          Line {line + 1}
                        </span>
                        <span className="terminal-font truncate">
                          {excerpt(text, needle)}
                        </span>
                      </button>
                    ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <p className="text-xs text-zinc-400">
        Pins last while the result remains in this session.
      </p>
    </section>
  );
}
