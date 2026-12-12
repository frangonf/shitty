import { FeedMemory } from "../core";
import { readAnchor, restoreAnchor } from "./feedAnchors";
import { ResultActions } from "./ResultActions";
import { History } from "./History";
import {
  type ReactNode,
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  formatCopyCommand,
  formatCopyOutput,
  formatCopyResult,
  completionOptions,
  isReusableCommand,
  isCommandItem,
  isShellOutputItem,
  splitCommandAtCursor,
  type CommandItem,
  type ShittyUiSnapshot,
  type ShellOutputItem,
} from "../core";

export interface ShittyUiHandle {
  /** Resume following and reveal the live block without stealing focus. */
  revealLive: () => void;
}

export type RunningSurface = (
  item: CommandItem,
) => { output: string[]; surface: ReactNode } | null;
export interface ShittyUiProps {
  memory?: FeedMemory | undefined;
  snapshot: ShittyUiSnapshot | null;
  theme?: "inherit" | "dark" | "light";
  renderRunning?: RunningSurface;
  subscribeBack?: (close: () => void) => () => void;
  onFocusInput?: () => void;
  onReuseCommand?: ((command: string) => void) | undefined;
  onInsertCompletion?: ((candidate: string) => void) | undefined;
  onCopy?: (text: string) => void | Promise<void>;
  onShare?: ((text: string) => Promise<void>) | undefined;
}

/** Shell output longer than this starts collapsed; commands start expanded. */
const SHELL_OUTPUT_COLLAPSE_LINES = 12;
const FOLLOW_THRESHOLD_PX = 24;

const ACTION_BUTTON =
  "min-h-8 touch-manipulation rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 active:bg-zinc-800";

export const ShittyUi = forwardRef<ShittyUiHandle, ShittyUiProps>(
  function ShittyUi(
    {
      snapshot,
      memory: sessionMemory,
      theme = "inherit",
      renderRunning,
      subscribeBack,
      onFocusInput,
      onReuseCommand,
      onInsertCompletion,
      onCopy,
      onShare,
    },
    ref,
  ) {
    const container = useRef<HTMLDivElement | null>(null);
    const content = useRef<HTMLDivElement | null>(null);
    const [localMemory] = useState(() => new FeedMemory());
    const memory = sessionMemory ?? localMemory;
    const [historyOpen, setHistoryOpen] = useState(false);
    const [pinned, setPinned] = useState(memory.pinned);
    const [following, setFollowing] = useState(memory.mode === "following");
    const followingRef = useRef(following);
    const [unread, setUnread] = useState(memory.unread);
    const [collapsed, setCollapsed] = useState<ReadonlyMap<number, boolean>>(
      memory.collapsed,
    );
    const [copied, setCopied] = useState<string | null>(null);
    const lastRevision = useRef<number | null>(memory.revision);
    const [copyError, setCopyError] = useState(false);
    const copyAttempt = useRef(0);
    const copiedTimer = useRef<number | null>(null);

    const revision = snapshot?.revision ?? null;
    const items = useMemo(() => snapshot?.items ?? [], [snapshot]);
    const integration = snapshot?.integration ?? "pending";
    const canReuseCommand = items.some(
      (item) => isCommandItem(item) && item.phase === "editing",
    );

    const setFollowingState = useCallback(
      (next: boolean) => {
        followingRef.current = next;
        memory.position(
          next ? "following" : "inspecting",
          next || !container.current ? null : readAnchor(container.current),
        );
        setFollowing(next);
      },
      [memory],
    );

    useLayoutEffect(() => {
      if (!snapshot) return;
      memory.remember(
        collapsed,
        pinned,
        snapshot.revision,
        unread,
        snapshot.items,
      );
      if (!following && container.current)
        restoreAnchor(container.current, memory.anchor);
    }, [memory, collapsed, pinned, snapshot, following, unread]);

    useEffect(() => {
      const select = () => {
        const selection = document.getSelection();
        if (
          selection &&
          !selection.isCollapsed &&
          container.current?.contains(selection.anchorNode)
        ) {
          setFollowingState(false);
          memory.position("selecting");
        } else if (memory.mode === "selecting") memory.position("inspecting");
      };
      document.addEventListener("selectionchange", select);
      return () => document.removeEventListener("selectionchange", select);
    }, [memory, setFollowingState]);

    useEffect(() => {
      if (!historyOpen) return;
      return subscribeBack?.(() => setHistoryOpen(false));
    }, [historyOpen, subscribeBack]);

    const gestureRef = useRef(false);
    const followingBeforeGestureRef = useRef(false);
    const beginGesture = useCallback(() => {
      gestureRef.current = true;
      followingBeforeGestureRef.current = followingRef.current;
    }, []);
    const endGesture = useCallback(() => {
      gestureRef.current = false;
    }, []);

    const scrollToLive = useCallback(() => {
      const node = container.current;
      if (!node) return;
      const cursor = node.querySelector("[data-composer-cursor]");
      if (cursor) {
        const liveCard = cursor.closest("[data-feed-item]");
        const hasCompletion = Boolean(
          liveCard?.querySelector("[data-editing-completion]"),
        );
        if (hasCompletion) {
          cursor.scrollIntoView({ block: "start", inline: "nearest" });
        } else {
          const viewport = node.getBoundingClientRect();
          const caret = cursor.getBoundingClientRect();
          const caretVisible =
            caret.top >= viewport.top && caret.bottom <= viewport.bottom;
          if (!caretVisible) {
            liveCard?.scrollIntoView({ block: "end", inline: "nearest" });
            cursor.scrollIntoView({ block: "nearest", inline: "nearest" });
          }
        }
        return;
      }
      node.scrollTop = node.scrollHeight;
    }, []);

    const revealLive = useCallback(() => {
      setFollowingState(true);
      setUnread(false);
      setHistoryOpen(false);
      scrollToLive();
    }, [scrollToLive, setFollowingState]);

    useImperativeHandle(ref, () => ({ revealLive }), [revealLive]);

    /**
     * The live end of the feed is a bottom sentinel, not the scroll offsets: a
     * running primary-screen surface repaints without a semantic revision, and
     * the sentinel stays authoritative while the viewport changes. Tests without
     * layout fall back to the bounded scroll metrics.
     */
    const atLiveEnd = useCallback((): boolean => {
      const node = container.current;
      if (!node) return true;
      const end = node.querySelector<HTMLElement>("[data-live-end]");
      if (end) {
        const endRect = end.getBoundingClientRect();
        if (endRect.width > 0 || endRect.height > 0) {
          return (
            endRect.bottom <=
            node.getBoundingClientRect().bottom + FOLLOW_THRESHOLD_PX
          );
        }
      }
      return (
        node.scrollHeight - node.scrollTop - node.clientHeight <=
        FOLLOW_THRESHOLD_PX
      );
    }, []);

    const focusLive = useCallback(() => {
      revealLive();
      onFocusInput?.();
    }, [onFocusInput, revealLive]);

    // Follow new output while the reader is at the live end of the feed.
    useEffect(() => {
      if (revision === null || !followingRef.current) return;
      const frame = requestAnimationFrame(() => {
        if (followingRef.current) scrollToLive();
      });
      return () => cancelAnimationFrame(frame);
    }, [revision, scrollToLive]);

    // Keep the live composer anchored when Gboard changes the visual viewport
    // or the feed's content grows under it.
    useEffect(() => {
      const node = container.current;
      if (!node) return;
      let frame = 0;
      const observer = new ResizeObserver(() => {
        if (!followingRef.current) {
          if (!gestureRef.current) restoreAnchor(node, memory.anchor);
          return;
        }
        // A viewport shrink (Gboard) that lands during an inspecting gesture must
        // not steal the reader's anchor; re-anchor only once the touch ends.
        if (gestureRef.current && !followingBeforeGestureRef.current) return;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          if (followingRef.current) scrollToLive();
        });
      });
      observer.observe(node);
      if (content.current) observer.observe(content.current);
      return () => {
        observer.disconnect();
        cancelAnimationFrame(frame);
      };
    }, [scrollToLive, memory]);

    // New output while inspecting becomes unread instead of stealing position.
    useEffect(() => {
      if (revision === null) return;
      const previous = lastRevision.current;
      lastRevision.current = revision;
      if (previous !== null && previous !== revision && !followingRef.current) {
        setUnread(true);
      }
    }, [revision]);

    useEffect(
      () => () => {
        copyAttempt.current++;
        if (copiedTimer.current !== null) {
          window.clearTimeout(copiedTimer.current);
        }
      },
      [],
    );

    const handleScroll = useCallback(() => {
      const node = container.current;
      if (!node) return;
      const cursor = node.querySelector("[data-composer-cursor]");
      const atLivePosition = cursor
        ? (() => {
            const viewport = node.getBoundingClientRect();
            const caret = cursor.getBoundingClientRect();
            return caret.top >= viewport.top && caret.bottom <= viewport.bottom;
          })()
        : atLiveEnd();
      if (memory.mode === "selecting") return;
      if (atLivePosition) {
        setFollowingState(true);
        setUnread(false);
      } else {
        setFollowingState(false);
      }
    }, [atLiveEnd, setFollowingState, memory]);

    const enterInspecting = useCallback(() => {
      setFollowingState(false);
    }, [setFollowingState]);

    const copyItem = useCallback(
      async (key: string, text: string) => {
        if (!onCopy) return;
        const attempt = ++copyAttempt.current;
        setCopyError(false);
        setCopied(null);
        try {
          const result = onCopy(text);
          if (result) await result;
        } catch {
          if (attempt === copyAttempt.current) setCopyError(true);
          return;
        }
        if (attempt !== copyAttempt.current) return;
        setCopied(key);
        if (copiedTimer.current !== null) {
          window.clearTimeout(copiedTimer.current);
        }
        copiedTimer.current = window.setTimeout(() => setCopied(null), 1500);
      },
      [onCopy],
    );

    const toggleCollapsed = useCallback(
      (id: number, next: boolean) => {
        setCollapsed((current) => {
          const updated = new Map(
            [...current].filter(([key]) =>
              items.some((item) => item.id === key),
            ),
          );
          updated.set(id, next);
          return updated;
        });
      },
      [items],
    );

    const isCollapsed = useCallback(
      (item: CommandItem | ShellOutputItem) => {
        const explicit = collapsed.get(item.id);
        if (explicit !== undefined) return explicit;
        return (
          isShellOutputItem(item) &&
          item.output.length > SHELL_OUTPUT_COLLAPSE_LINES
        );
      },
      [collapsed],
    );

    const showConnecting = revision === null || integration === "pending";
    return (
      <div
        data-shittyui={theme}
        className="absolute inset-0 flex flex-col text-zinc-100"
      >
        {copyError && (
          <p role="alert" className="p-2 text-sm text-red-300">
            Could not copy to the clipboard. Check clipboard access and try
            again.
          </p>
        )}
        {items.some(
          (item) => item.kind === "shellOutput" || item.phase === "completed",
        ) && (
          <div className="flex shrink-0 justify-end border-b border-zinc-800 px-2">
            <button
              className="min-h-9 px-2 text-xs text-zinc-300"
              onClick={() => {
                setFollowingState(false);
                setHistoryOpen(true);
              }}
            >
              Search history
            </button>
          </div>
        )}
        {historyOpen && (
          <History
            items={items}
            pinned={pinned}
            onClose={() => setHistoryOpen(false)}
            onPin={(id) =>
              setPinned((current) => {
                const next = new Set(
                  items
                    .filter((entry) => current.has(entry.id))
                    .map((entry) => entry.id),
                );
                if (!next.delete(id)) next.add(id);
                return next;
              })
            }
            onOpen={(id, line) => {
              setHistoryOpen(false);
              setFollowingState(false);
              toggleCollapsed(id, false);
              memory.position("inspecting", {
                id,
                line: line < 0 ? null : line,
                offset: 0,
              });
            }}
          />
        )}
        <div
          ref={container}
          onScroll={handleScroll}
          onPointerDownCapture={beginGesture}
          onPointerUpCapture={endGesture}
          onPointerCancelCapture={endGesture}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-zinc-950 p-2"
          aria-label="ShittyUI conversation"
        >
          <div ref={content} className="flex min-h-full flex-col gap-3">
            {showConnecting && (
              <p className="px-2 py-3 text-sm text-zinc-500">
                Connecting to shell…
              </p>
            )}
            {items.map((item) =>
              isCommandItem(item) ? (
                <CommandCard
                  key={item.id}
                  item={item}
                  collapsed={isCollapsed(item)}
                  copied={copied}
                  canReuseCommand={canReuseCommand}
                  renderRunning={renderRunning}
                  onFocusComposer={onFocusInput ? focusLive : undefined}
                  onEnterInspecting={enterInspecting}
                  onReuseCommand={onReuseCommand}
                  onInsertCompletion={onInsertCompletion}
                  onCopy={
                    onCopy ? (key, text) => void copyItem(key, text) : undefined
                  }
                  onShare={onShare}
                  onToggleCollapsed={toggleCollapsed}
                />
              ) : (
                <ShellOutputCard
                  key={item.id}
                  item={item}
                  collapsed={isCollapsed(item)}
                  onToggleCollapsed={toggleCollapsed}
                  onEnterInspecting={enterInspecting}
                />
              ),
            )}
          </div>
          <div data-live-end aria-hidden="true" className="h-px" />
        </div>
        {items.length > 0 && !following && (
          <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-end px-2">
            <button
              type="button"
              className={`${ACTION_BUTTON} pointer-events-auto font-semibold ${
                unread
                  ? "border-amber-600 bg-amber-700 text-white"
                  : "bg-zinc-900/90"
              }`}
              aria-label="Jump to latest"
              onMouseDown={(event) => event.preventDefault()}
              onClick={revealLive}
            >
              {unread ? "New output" : "Jump to latest"}
            </button>
          </div>
        )}
      </div>
    );
  },
);

function CommandCard({
  item,
  collapsed,
  copied,
  canReuseCommand,
  renderRunning,
  onFocusComposer,
  onEnterInspecting,
  onReuseCommand,
  onInsertCompletion,
  onCopy,
  onShare,
  onToggleCollapsed,
}: {
  item: CommandItem;
  collapsed: boolean;
  copied: string | null;
  canReuseCommand: boolean;
  renderRunning: RunningSurface | undefined;
  onFocusComposer: (() => void) | undefined;
  onEnterInspecting: () => void;
  onReuseCommand?: ((command: string) => void) | undefined;
  onInsertCompletion?: ((candidate: string) => void) | undefined;
  onCopy: ((key: string, text: string) => void) | undefined;
  onShare: ShittyUiProps["onShare"];
  onToggleCollapsed: (id: number, collapsed: boolean) => void;
}) {
  if (item.phase === "editing") {
    const { beforeCursor, afterCursor } = splitCommandAtCursor(
      item.command,
      item.cursorOffset,
    );
    return (
      <article
        data-feed-item={item.id}
        aria-label="Live shell prompt"
        className="scroll-mb-16 rounded-lg border border-amber-800/60 bg-zinc-900/80"
      >
        <button
          type="button"
          className="flex w-full min-w-0 touch-manipulation items-baseline gap-2 px-3 py-3 text-left"
          onMouseDown={(event) => event.preventDefault()}
          disabled={!onFocusComposer}
          onClick={onFocusComposer}
          aria-label="Focus the live shell prompt"
        >
          <span className="font-mono text-sm text-amber-400">❯</span>
          <code className="terminal-font min-w-0 flex-1 text-sm break-words whitespace-pre-wrap text-zinc-100">
            <span data-composer-before-cursor>{beforeCursor}</span>
            <span
              data-composer-cursor
              aria-hidden="true"
              className="inline-block h-[1.05em] w-0.5 translate-y-[0.15em] bg-amber-300 motion-safe:animate-pulse"
            />
            <span data-composer-suggestion className="text-zinc-500">
              {afterCursor}
            </span>
            {onFocusComposer && item.command === "" && (
              <span className="text-zinc-500">type to run…</span>
            )}
          </code>
        </button>
        {item.output.length > 0 && (
          <div
            data-editing-completion
            className="max-h-[40vh] overflow-y-auto border-t border-zinc-800 bg-zinc-950/70"
            aria-label="Completion options"
          >
            <CompletionOptions
              lines={item.output}
              truncated={item.outputTruncated}
              onInsert={onInsertCompletion}
            />
          </div>
        )}
      </article>
    );
  }

  const status =
    item.phase === "running" ? (
      <span className="shrink-0 rounded bg-amber-950 px-1.5 py-0.5 text-xs text-amber-300">
        running
      </span>
    ) : (
      <span
        className={`shrink-0 rounded px-1.5 py-0.5 text-xs ${
          item.exitStatus === 0
            ? "bg-emerald-950 text-emerald-300"
            : item.exitStatus === null
              ? "bg-zinc-800 text-zinc-300"
              : "bg-red-950 text-red-300"
        }`}
      >
        {item.exitStatus === null ? "exit unknown" : `exit ${item.exitStatus}`}
      </span>
    );

  const copyKey = `command-${item.id}-command`;
  const outputKey = `command-${item.id}-output`;
  const resultKey = `command-${item.id}-result`;
  const live = item.phase === "running" ? renderRunning?.(item) : null;
  const reflowableOutput = live?.output ?? item.output;

  return (
    <article
      data-feed-item={item.id}
      aria-label={`Command ${item.command}`}
      data-live-fill={item.phase === "running" ? "" : undefined}
      onPointerDown={onEnterInspecting}
      className={
        item.phase === "running" && live
          ? "-mx-2 -mb-2 flex min-h-0 flex-1 flex-col overflow-hidden"
          : "overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950 shadow-sm"
      }
    >
      <header
        className={
          item.phase === "running"
            ? "flex items-center gap-2 px-3 py-1"
            : "grid gap-1 border-b border-zinc-800 bg-zinc-900/70 px-3 py-2"
        }
      >
        <div className="flex min-w-0 items-start gap-2">
          <code className="terminal-font min-w-0 flex-1 text-sm break-words whitespace-pre-wrap text-zinc-100">
            {item.command || "(command unavailable)"}
          </code>
          {item.durationMs !== undefined && (
            <span className="shrink-0 text-xs text-zinc-400">
              {item.durationMs < 1000
                ? item.durationMs + " ms"
                : (item.durationMs / 1000).toFixed(1) + " s"}
            </span>
          )}
          {status}
        </div>
        {item.workingDirectory && item.phase !== "running" && (
          <p className="truncate text-xs text-zinc-500">
            {item.workingDirectory}
          </p>
        )}
      </header>

      {item.phase === "completed" && (
        <div className="flex flex-wrap gap-1 border-b border-zinc-900 px-2 py-1.5">
          {onCopy && (
            <>
              {" "}
              <button
                type="button"
                className={ACTION_BUTTON}
                onClick={() => onCopy(copyKey, formatCopyCommand(item.command))}
              >
                {copied === copyKey ? "Copied" : "Copy command"}
              </button>
              <button
                type="button"
                className={ACTION_BUTTON}
                onClick={() => onCopy(outputKey, formatCopyOutput(item.output))}
              >
                {copied === outputKey ? "Copied" : "Copy output"}
              </button>
              <button
                type="button"
                className={ACTION_BUTTON}
                onClick={() =>
                  onCopy(resultKey, formatCopyResult(item.command, item.output))
                }
              >
                {copied === resultKey ? "Copied" : "Copy result"}
              </button>
            </>
          )}
          {item.output.length > 0 && (
            <button
              type="button"
              className={ACTION_BUTTON}
              aria-label={collapsed ? "Expand output" : "Collapse output"}
              aria-expanded={!collapsed}
              onClick={() => onToggleCollapsed(item.id, !collapsed)}
            >
              {collapsed ? "Expand output" : "Collapse output"}
            </button>
          )}
          {onReuseCommand &&
            canReuseCommand &&
            !item.commandTruncated &&
            isReusableCommand(item.command) && (
              <button
                type="button"
                className={ACTION_BUTTON}
                aria-label="Edit command at the live prompt"
                onClick={() => onReuseCommand(item.command)}
              >
                Edit
              </button>
            )}
          <ResultActions
            share={onShare}
            item={item}
            copy={onCopy}
            copied={copied}
          />
        </div>
      )}

      {item.commandTruncated && (
        <p className="px-3 py-1 text-xs text-amber-400">Command truncated</p>
      )}
      {item.outputTruncated && <TruncatedOutput />}
      {reflowableOutput.length > 0 &&
        (collapsed ? (
          <p className="px-3 py-2 text-xs text-zinc-500">
            {reflowableOutput.length} output lines hidden
          </p>
        ) : (
          <OutputLines lines={reflowableOutput} />
        ))}

      {live?.surface}
    </article>
  );
}

function TruncatedOutput() {
  return <p className="px-3 py-1 text-xs text-amber-400">Output truncated</p>;
}

function ShellOutputCard({
  item,
  collapsed,
  onToggleCollapsed,
  onEnterInspecting,
}: {
  item: ShellOutputItem;
  collapsed: boolean;
  onToggleCollapsed: (id: number, collapsed: boolean) => void;
  onEnterInspecting: () => void;
}) {
  return (
    <article
      data-feed-item={item.id}
      aria-label="Shell output"
      onPointerDown={onEnterInspecting}
      className="overflow-hidden rounded-lg border border-zinc-800/70 bg-zinc-950/60"
    >
      <header className="flex items-center justify-between gap-2 px-3 py-1.5">
        <p className="text-xs tracking-wide text-zinc-500 uppercase">
          Shell output
        </p>
        {item.output.length > 0 && (
          <button
            type="button"
            className={ACTION_BUTTON}
            aria-label={
              collapsed ? "Expand shell output" : "Collapse shell output"
            }
            aria-expanded={!collapsed}
            onClick={() => onToggleCollapsed(item.id, !collapsed)}
          >
            {collapsed ? "Expand" : "Collapse"}
          </button>
        )}
      </header>
      {item.outputTruncated && <TruncatedOutput />}
      {!collapsed &&
        (item.output.length > 0 ? <OutputLines lines={item.output} /> : null)}
      {collapsed && (
        <p className="px-3 pb-2 text-xs text-zinc-500">
          {item.output.length} output lines hidden
        </p>
      )}
    </article>
  );
}

function CompletionOptions({
  lines,
  truncated,
  onInsert,
}: {
  lines: string[];
  truncated: boolean;
  onInsert: ShittyUiProps["onInsertCompletion"];
}) {
  const { choices, truncated: limited } = completionOptions(lines);
  return (
    <div className="flex flex-wrap gap-2 px-3 py-2">
      {choices.map((choice) => (
        <button
          key={choice}
          type="button"
          className="terminal-font min-h-9 touch-manipulation rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-left text-sm text-zinc-200 active:border-amber-600 active:bg-zinc-800"
          aria-label={`Insert completion ${choice}`}
          onMouseDown={(event) => event.preventDefault()}
          disabled={!onInsert}
          onClick={() => onInsert?.(choice)}
        >
          {choice}
        </button>
      ))}
      {(truncated || limited) && (
        <span className="self-center text-xs text-zinc-500">
          More choices omitted…
        </span>
      )}
    </div>
  );
}

const OutputLines = memo(function OutputLines({ lines }: { lines: string[] }) {
  return (
    <div className="grid px-3 py-2 text-sm leading-relaxed text-zinc-300">
      {lines.map((line, index) => (
        <div
          // Logical lines are immutable but may repeat, so ordinal is the stable identity.
          key={index}
          data-output-line={index}
          className="terminal-font min-w-0 break-words whitespace-pre-wrap"
        >
          {line || "\u00a0"}
        </div>
      ))}
    </div>
  );
});
