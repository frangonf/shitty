import { useState, useMemo, useDeferredValue } from "react";
import { historyMatches, type HistoryFilter } from "@shittyui/core";
import type { FeedItem } from "@shittyui/core";

export function History({
  initialFilter = "all",
  items,
  pinned,
  onOpen,
  onStage,
  onClose,
  onPin,
}: {
  initialFilter?: HistoryFilter;
  items: FeedItem[];
  pinned: ReadonlySet<number>;
  onOpen: (id: number, line: number) => void;
  onStage?: ((command: string) => void) | undefined;
  onClose: () => void;
  onPin: (id: number) => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<HistoryFilter>(initialFilter);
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
        onChange={(event) => setQuery(event.target.value)}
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
            onClick={() => setFilter(f)}
          >
            {f}
          </button>
        ))}
      </div>
      <div className="min-h-0 divide-y divide-zinc-800 overflow-y-auto">
        {hits.length === 0 && (
          <p className="p-3 text-zinc-400">No matching results</p>
        )}
        {hits.map((hit) => (
          <div key={hit.id} className="flex items-center gap-2 py-1">
            <button
              type="button"
              className="min-h-14 min-w-0 flex-1 text-left"
              onClick={() => onOpen(hit.id, hit.line)}
            >
              <span className="flex items-center gap-2 text-sm">
                <span className="terminal-font min-w-0 flex-1 truncate">
                  {hit.title}
                </span>
                {!!hit.exitStatus && (
                  <span className="shrink-0 rounded bg-red-950 px-1.5 py-0.5 text-xs text-red-300">
                    exit {hit.exitStatus}
                  </span>
                )}
              </span>
              {hit.preview && (
                <span className="block truncate text-xs text-zinc-400">
                  {hit.preview}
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
              aria-label={pinned.has(hit.id) ? "Unpin result" : "Pin result"}
              aria-pressed={pinned.has(hit.id)}
              onClick={() => onPin(hit.id)}
            >
              {pinned.has(hit.id) ? "★" : "☆"}
            </button>
          </div>
        ))}
      </div>
      <p className="text-xs text-zinc-400">
        Pins last while the result remains in this session.
      </p>
    </section>
  );
}
