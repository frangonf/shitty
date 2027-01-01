import { FeedMemory } from "@shittyui/core";
import { readAnchor, restoreAnchor } from "./feedAnchors.js";
import { ResultActions } from "./ResultActions.js";
import { ResultViews } from "./ResultViews.js";
import { PaperReader } from "./PaperReader.js";
import { History } from "./History.js";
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
  searchText,
  splitCommandAtCursor,
  type CommandItem,
  type HistoryFilter,
  type ResultPlugin,
  type ShittyUiSnapshot,
  type ShellOutputItem,
} from "@shittyui/core";

export interface ShittyUiHandle {
  /** Resume following and reveal the live block without stealing focus. */
  revealLive: () => void;
  openHistory: (filter?: HistoryFilter) => void;
}

export type RunningSurface = (
  item: CommandItem,
) => { output: string[]; surface: ReactNode } | null;
export interface ShittyUiProps {
  memory?: FeedMemory | undefined;
  snapshot: ShittyUiSnapshot | null;
  /** Keep reading state while a grid or alternate-screen app owns the display. */
  presented?: boolean;
  /** Opt-in views for complete, immutable output, chosen by the reader. */
  resultPlugins?: readonly ResultPlugin[] | undefined;
  /** Offer a high-contrast paged reader for completed logical output. */
  pagedResults?: boolean;
  theme?: "inherit" | "dark" | "light";
  externalHistory?: boolean;
  /** Host-owned launchers can stage a draft without sending any shell input. */
  onStageCommand?: ((command: string) => void) | undefined;
  renderRunning?: RunningSurface;
  /** A host may preserve a final grid separately from logical command output. */
  renderCompleted?: (
    item: CommandItem,
  ) => { surface: ReactNode; status?: string } | null;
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

export const ShittyUi = /*#__PURE__*/ forwardRef<ShittyUiHandle, ShittyUiProps>(
  function ShittyUi(
    {
      snapshot,
      presented = true,
      resultPlugins,
      pagedResults = false,
      memory: sessionMemory,
      theme = "inherit",
      externalHistory,
      onStageCommand,
      renderRunning,
      renderCompleted,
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
    const [historyOpen, setHistoryOpen] = useState<{
      filter: HistoryFilter;
      query: string;
    } | null>(null);
    const previousQuery = useRef("");
    const [page, setPage] = useState<{
      id: number;
      button: HTMLButtonElement;
    } | null>(null);
    const [pageLost, setPageLost] = useState(false);
    const pageButton = useRef<HTMLButtonElement | null>(null);
    const [located, setLocated] = useState<{ id: number; line: number } | null>(
      null,
    );
    const [tools, setTools] = useState<number | null>(null);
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
    const reading =
      pagedResults && page !== null
        ? items.find(
            (item): item is CommandItem =>
              item.id === page.id &&
              isCommandItem(item) &&
              item.phase === "completed" &&
              item.output.length > 0,
          )
        : undefined;
    const overlay = !!historyOpen || !!reading;

    // Drop the id on eviction or opt-out, including before a later refresh
    // could expose the same id again.
    if (!reading && page !== null) {
      setPage(null);
      setPageLost(pagedResults);
    }
    useLayoutEffect(() => {
      // Remember the button only once its reader is on screen. A result that
      // disappears before that must not move focus later.
      if (page) {
        pageButton.current = page.button;
        return;
      }
      const button = pageButton.current;
      pageButton.current = null;
      if (presented && button)
        (button.isConnected ? button : container.current)?.focus({
          preventScroll: true,
        });
    }, [page, presented]);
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
      if (presented && !following && container.current)
        restoreAnchor(container.current, memory.anchor);
    }, [memory, collapsed, pinned, snapshot, following, unread, presented]);

    useLayoutEffect(() => {
      if (!presented || tools === null) return;
      const node = container.current;
      const panel = node?.querySelector<HTMLElement>("[data-result-tools]");
      if (!node || !panel) return;
      // Reveal the tools and the first match without pushing the command above
      // the viewport. Keep this explicit scroll as the next reading anchor.
      const viewport = node.getBoundingClientRect();
      const area = panel.getBoundingClientRect();
      const delta = Math.min(
        area.top - viewport.top - 44,
        area.bottom + 56 - viewport.bottom,
      );
      if (delta > 0) {
        node.scrollTop += delta;
        if (!followingRef.current)
          memory.position("inspecting", readAnchor(node));
      }
    }, [tools, memory, presented]);

    useEffect(() => {
      if (!presented) {
        if (memory.mode === "selecting") memory.position("inspecting");
        return;
      }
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
    }, [memory, setFollowingState, presented]);

    useEffect(() => {
      if (!presented || !overlay) return;
      return subscribeBack?.(() => {
        setHistoryOpen(null);
        setPage(null);
      });
    }, [overlay, subscribeBack, presented]);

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
      setTools(null);
      setLocated(null);
      setPage(null);
      setHistoryOpen(null);
      scrollToLive();
    }, [scrollToLive, setFollowingState]);

    const openHistory = useCallback(
      (filter: HistoryFilter = "all") => {
        setPage(null);
        setTools(null);
        setFollowingState(false);
        setHistoryOpen({
          filter,
          query: filter === "all" ? previousQuery.current : "",
        });
      },
      [setFollowingState],
    );
    useImperativeHandle(ref, () => ({ revealLive, openHistory }), [
      revealLive,
      openHistory,
    ]);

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
      if (!presented || revision === null || !followingRef.current) return;
      const frame = requestAnimationFrame(() => {
        if (followingRef.current) scrollToLive();
      });
      return () => cancelAnimationFrame(frame);
    }, [revision, scrollToLive, presented]);

    // Keep the live composer anchored when Gboard changes the visual viewport
    // or the feed's content grows under it.
    useEffect(() => {
      const node = container.current;
      if (!presented || !node) {
        gestureRef.current = false;
        return;
      }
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
    }, [scrollToLive, memory, presented]);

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

    function togglePin(id: number) {
      setPinned((current) => {
        const next = new Set(
          items
            .filter((entry) => current.has(entry.id))
            .map((entry) => entry.id),
        );
        if (!next.delete(id)) next.add(id);
        return next;
      });
    }
    const showConnecting = revision === null || integration === "pending";
    const pinCount = items.filter((item) => pinned.has(item.id)).length;
    return (
      <div
        data-shittyui={theme}
        inert={!presented}
        className="absolute inset-0 flex flex-col text-zinc-100"
      >
        {copyError && (
          <p role="alert" className="p-2 text-sm text-red-300">
            Could not copy to the clipboard. Check clipboard access and try
            again.
          </p>
        )}
        {pageLost && (
          <p role="status" className="flex items-center p-2 text-sm">
            <span className="flex-1">
              The result you were reading is no longer available.
            </span>
            <button
              type="button"
              className={ACTION_BUTTON}
              onClick={() => setPageLost(false)}
            >
              Dismiss
            </button>
          </p>
        )}
        {!externalHistory &&
          items.some(
            (item) => item.kind === "shellOutput" || item.phase === "completed",
          ) && (
            <div
              inert={overlay}
              className="flex shrink-0 justify-end border-b border-zinc-800 px-2"
            >
              {pinCount > 0 && (
                <button
                  type="button"
                  className="min-h-10 px-2 text-xs text-amber-400"
                  onClick={() => openHistory("pinned")}
                >
                  Pinned · {pinCount}
                </button>
              )}
              <button
                className="min-h-9 px-2 text-xs text-zinc-300"
                onClick={() => openHistory()}
              >
                Search history
              </button>
            </div>
          )}
        {reading && (
          <PaperReader
            key={reading.id}
            item={reading}
            presented={presented}
            onClose={() => setPage(null)}
          />
        )}
        {historyOpen && (
          <History
            key={historyOpen.filter}
            initialFilter={historyOpen.filter}
            initialQuery={historyOpen.query}
            onQueryChange={(query) => {
              previousQuery.current = query;
            }}
            onStage={onStageCommand}
            items={items}
            pinned={pinned}
            onClose={() => setHistoryOpen(null)}
            onPin={togglePin}
            onOpen={(id, line) => {
              setHistoryOpen(null);
              setLocated(line < 0 ? null : { id, line });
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
          tabIndex={-1}
          inert={overlay}
          onScroll={presented && !overlay ? handleScroll : undefined}
          onPointerDownCapture={beginGesture}
          onPointerUpCapture={endGesture}
          onPointerCancelCapture={endGesture}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-zinc-950 p-2"
          aria-label="ShittyUI conversation"
        >
          <div ref={content} className="flex min-h-full flex-col gap-1">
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
                  located={located?.id === item.id ? located.line : null}
                  toolsOpen={tools === item.id}
                  onTools={() => setTools(tools === item.id ? null : item.id)}
                  pinned={pinned.has(item.id)}
                  onPin={() => togglePin(item.id)}
                  preview={
                    !collapsed.has(item.id) &&
                    item.phase === "completed" &&
                    item.output.length > 14
                  }
                  hostDraft={!!onStageCommand}
                  collapsed={isCollapsed(item)}
                  copied={copied}
                  canReuseCommand={canReuseCommand || !!onStageCommand}
                  renderRunning={renderRunning}
                  renderCompleted={renderCompleted}
                  resultPlugins={resultPlugins}
                  onReadPages={
                    pagedResults
                      ? (button) => {
                          setFollowingState(false);
                          setPageLost(false);
                          setPage({ id: item.id, button });
                        }
                      : undefined
                  }
                  onFocusComposer={onFocusInput ? focusLive : undefined}
                  onEnterInspecting={enterInspecting}
                  onReuseCommand={onStageCommand ?? onReuseCommand}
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
                  pinned={pinned.has(item.id)}
                  located={located?.id === item.id ? located.line : null}
                  collapsed={isCollapsed(item)}
                  onToggleCollapsed={toggleCollapsed}
                  onEnterInspecting={enterInspecting}
                />
              ),
            )}
          </div>
          <div data-live-end aria-hidden="true" className="h-px" />
        </div>
        {items.length > 0 && !following && !overlay && (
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
  located,
  toolsOpen,
  onTools,
  pinned,
  onPin,
  preview,
  hostDraft,
  collapsed,
  copied,
  canReuseCommand,
  renderRunning,
  renderCompleted,
  resultPlugins,
  onReadPages,
  onFocusComposer,
  onEnterInspecting,
  onReuseCommand,
  onInsertCompletion,
  onCopy,
  onShare,
  onToggleCollapsed,
}: {
  item: CommandItem;
  located: number | null;
  toolsOpen: boolean;
  onTools: () => void;
  pinned: boolean;
  onPin: () => void;
  preview: boolean;
  hostDraft: boolean;
  collapsed: boolean;
  copied: string | null;
  canReuseCommand: boolean;
  renderRunning: RunningSurface | undefined;
  renderCompleted: ShittyUiProps["renderCompleted"];
  resultPlugins: ShittyUiProps["resultPlugins"];
  onReadPages: ((button: HTMLButtonElement) => void) | undefined;
  onFocusComposer: (() => void) | undefined;
  onEnterInspecting: () => void;
  onReuseCommand?: ((command: string) => void) | undefined;
  onInsertCompletion?: ((candidate: string) => void) | undefined;
  onCopy: ((key: string, text: string) => void) | undefined;
  onShare: ShittyUiProps["onShare"];
  onToggleCollapsed: (id: number, collapsed: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [wrap, setWrap] = useState(true);
  const filter = toolsOpen ? searchText(query) : "";
  const matches = useMemo(
    () =>
      filter
        ? item.output.filter((line) => searchText(line).includes(filter))
        : null,
    [filter, item.output],
  );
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

  const finalScreen =
    item.phase === "completed" ? renderCompleted?.(item) : null;
  const completed = item.phase === "completed";
  const failed = item.exitStatus !== null && item.exitStatus !== 0;
  const live = item.phase === "running" ? renderRunning?.(item) : null;
  const lines = live?.output ?? item.output;
  const hasOutput = completed && !finalScreen && lines.length > 0;
  const toggleLabel = collapsed ? "Expand output" : "Collapse output";
  const action =
    "inline-flex size-10 shrink-0 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-2 active:bg-zinc-800";
  const copyKey = "command-" + item.id + "-command";
  const outputKey = "command-" + item.id + "-output";
  const resultKey = "command-" + item.id + "-result";
  const matchesKey = "command-" + item.id + "-matches";
  const prompt = (
    <svg
      aria-hidden="true"
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path d={hasOutput && !collapsed ? "m3 6 5 5 5-5" : "m6 3 5 5-5 5"} />
    </svg>
  );
  return (
    <article
      data-feed-item={item.id}
      aria-label={`Command ${item.command}`}
      data-live-fill={item.phase === "running" ? "" : undefined}
      onPointerDown={onEnterInspecting}
      onKeyDown={(e) => {
        if (toolsOpen && e.key === "Escape") {
          e.stopPropagation();
          onTools();
          e.currentTarget
            .querySelector<HTMLButtonElement>("[data-tools]")
            ?.focus();
        }
      }}
      className={
        !completed && live
          ? "-mx-2 -mb-2 flex min-h-0 flex-1 flex-col overflow-hidden"
          : "relative min-w-0 shrink-0 overflow-hidden rounded-lg border " +
            (failed ? "border-red-950" : "border-zinc-800")
      }
    >
      <header
        className={
          completed
            ? "flex items-start gap-1 bg-zinc-900/70 pr-1"
            : "flex items-center gap-2 px-3 py-1"
        }
      >
        {hasOutput ? (
          <button
            type="button"
            className={action + " text-amber-400"}
            aria-label={toggleLabel}
            aria-expanded={!collapsed}
            title={toggleLabel}
            onClick={() => onToggleCollapsed(item.id, !collapsed)}
          >
            {prompt}
          </button>
        ) : (
          completed && (
            <span className="flex size-10 shrink-0 items-center justify-center text-amber-400">
              {prompt}
            </span>
          )
        )}
        <code
          className={
            "terminal-font min-w-0 flex-1 text-sm text-zinc-100 " +
            (completed ? "py-2.5 break-words whitespace-pre-wrap" : "truncate")
          }
        >
          {item.command || "(command unavailable)"}
        </code>
        {pinned && (
          <span aria-label="Pinned" className="py-2.5 text-sm text-amber-400">
            ★
          </span>
        )}
        {item.durationMs !== undefined && (
          <span
            className={
              "shrink-0 self-start py-3 text-xs text-zinc-400 " +
              (toolsOpen ? "" : "max-sm:sr-only")
            }
          >
            {item.durationMs < 1000
              ? item.durationMs + " ms"
              : (item.durationMs / 1000).toFixed(1) + " s"}
          </span>
        )}
        {!completed ? (
          <span className="rounded bg-amber-950 px-1.5 py-0.5 text-xs text-amber-300">
            running
          </span>
        ) : item.exitStatus === 0 ? (
          <span
            className="grid h-10 w-5 shrink-0 place-items-center text-emerald-300"
            title="exit 0"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              stroke="currentColor"
              strokeWidth="2"
              fill="none"
              aria-hidden="true"
            >
              <path d="M2 8l4 4 8-8" />
            </svg>
            <span className="sr-only">exit 0</span>
          </span>
        ) : (
          <span
            className={
              "mt-2.5 rounded px-1.5 py-0.5 text-xs " +
              (failed ? "bg-red-950 text-red-300" : "bg-zinc-800 text-zinc-300")
            }
          >
            {item.exitStatus === null
              ? (finalScreen?.status ?? "exit unknown")
              : "exit " + item.exitStatus}
          </span>
        )}
        {completed &&
          onReuseCommand &&
          canReuseCommand &&
          !item.commandTruncated &&
          (hostDraft || isReusableCommand(item.command)) && (
            <button
              type="button"
              aria-label="Edit command at the live prompt"
              title="Edit command"
              className={action}
              onClick={() => onReuseCommand(item.command)}
            >
              <svg
                aria-hidden="true"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <path d="m4 10 5 5m-5-5 5-5M4 10h10a6 6 0 0 1 0 12h-2" />
              </svg>
            </button>
          )}
        {completed && (
          <button
            type="button"
            data-tools=""
            aria-label="Result actions"
            aria-expanded={toolsOpen}
            title="Result actions"
            className={action}
            onClick={() => {
              setQuery("");
              onTools();
            }}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              fill="currentColor"
              aria-hidden="true"
            >
              <circle cx="3" cy="9" r="1.65" />
              <circle cx="9" cy="9" r="1.65" />
              <circle cx="15" cy="9" r="1.65" />
            </svg>
          </button>
        )}
      </header>
      {completed && toolsOpen && (
        <div
          data-result-tools=""
          className="flex flex-wrap items-center gap-1.5 border-y border-zinc-800 bg-zinc-900/50 px-3 py-2"
        >
          {item.workingDirectory && (
            <p className="terminal-font w-full truncate pb-1 text-xs text-zinc-400">
              {item.workingDirectory}
            </p>
          )}
          {onCopy && (
            <button
              type="button"
              className={ACTION_BUTTON}
              onClick={() => onCopy(copyKey, formatCopyCommand(item.command))}
            >
              {copied === copyKey ? "Copied" : "Copy command"}
            </button>
          )}
          {onCopy && hasOutput && (
            <>
              <button
                type="button"
                className={ACTION_BUTTON}
                onClick={() => onCopy(outputKey, formatCopyOutput(lines))}
              >
                {copied === outputKey ? "Copied" : "Copy output"}
              </button>
              <button
                type="button"
                className={ACTION_BUTTON}
                onClick={() =>
                  onCopy(resultKey, formatCopyResult(item.command, lines))
                }
              >
                {copied === resultKey ? "Copied" : "Copy result"}
              </button>
            </>
          )}
          <button
            type="button"
            className={ACTION_BUTTON}
            aria-pressed={pinned}
            onClick={onPin}
          >
            {pinned ? "Unpin" : "Pin result"}
          </button>
          {hasOutput && onReadPages && (
            <button
              type="button"
              className={ACTION_BUTTON}
              aria-haspopup="dialog"
              onClick={(event) => onReadPages(event.currentTarget)}
            >
              Read pages
            </button>
          )}
          {hasOutput && (
            <button
              type="button"
              className={ACTION_BUTTON}
              aria-pressed={wrap}
              onClick={() => {
                if (collapsed || preview) onToggleCollapsed(item.id, false);
                setWrap(!wrap);
              }}
            >
              Wrap lines
            </button>
          )}
          {hasOutput && lines.length > 1 && (
            <div className="flex w-full items-center gap-2 text-xs text-zinc-400">
              <input
                type="search"
                aria-label="Filter output"
                placeholder="Filter output…"
                className="min-h-10 min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-950 px-2 text-sm text-zinc-100"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {matches && (
                <>
                  <span role="status">
                    {matches.length} of {lines.length}
                  </span>
                  {onCopy && matches.length > 0 && (
                    <button
                      className={ACTION_BUTTON}
                      onClick={() =>
                        onCopy(matchesKey, formatCopyOutput(matches))
                      }
                    >
                      {copied === matchesKey ? "Copied" : "Copy matches"}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          {!finalScreen && (
            <ResultActions
              share={onShare}
              item={item}
              copy={onCopy}
              copied={copied}
            />
          )}
        </div>
      )}
      {hasOutput && !!resultPlugins?.length && (
        <ResultViews
          plugins={resultPlugins}
          output={lines}
          truncated={item.outputTruncated}
          showPicker={toolsOpen}
        />
      )}
      {item.commandTruncated && (
        <p className="px-3 py-1 text-xs text-amber-400">Command truncated</p>
      )}
      {item.outputTruncated && <TruncatedOutput />}
      {!finalScreen &&
        lines.length > 0 &&
        (matches ? (
          matches.length ? (
            <OutputLines
              lines={lines}
              filter={filter}
              wrap={wrap}
              located={located}
            />
          ) : (
            <p className="px-3 py-2 text-sm text-zinc-400">No matching lines</p>
          )
        ) : collapsed ? (
          <p className="px-3 py-2 text-xs text-zinc-500">
            {lines.length} output lines hidden
          </p>
        ) : preview ? (
          <>
            <OutputLines lines={lines.slice(0, 2)} />
            <button
              type="button"
              onClick={() => onToggleCollapsed(item.id, false)}
              className="min-h-9 w-full border-y border-zinc-800 px-3 text-left text-xs text-amber-400 hover:bg-zinc-900"
            >
              Show {lines.length - 6} more lines
            </button>
            <OutputLines lines={lines.slice(-4)} start={lines.length - 4} />
          </>
        ) : (
          <OutputLines lines={lines} wrap={wrap} located={located} />
        ))}
      {live?.surface}
      {finalScreen?.surface}
    </article>
  );
}

function TruncatedOutput() {
  return <p className="px-3 py-1 text-xs text-amber-400">Output truncated</p>;
}

function ShellOutputCard({
  item,
  pinned,
  located,
  collapsed,
  onToggleCollapsed,
  onEnterInspecting,
}: {
  item: ShellOutputItem;
  pinned: boolean;
  located: number | null;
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
          {pinned && (
            <span aria-label="Pinned" className="ml-2 text-amber-400">
              ★
            </span>
          )}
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
        (item.output.length > 0 ? (
          <OutputLines lines={item.output} located={located} />
        ) : null)}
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

const OutputLines = /*#__PURE__*/ memo(function OutputLines({
  lines,
  start = 0,
  filter = "",
  wrap = true,
  located,
}: {
  lines: string[];
  start?: number;
  filter?: string;
  wrap?: boolean;
  located?: number | null;
}) {
  return (
    <div
      className={`grid px-3 py-2 text-sm leading-relaxed text-zinc-300 ${wrap ? "" : "overflow-x-auto overscroll-x-contain"}`}
    >
      {lines.map((line, index) =>
        filter && !searchText(line).includes(filter) ? null : (
          <div
            // Logical lines are immutable but may repeat, so ordinal is the stable identity.
            key={index}
            data-output-line={start + index}
            aria-current={located === start + index ? "location" : undefined}
            className={`terminal-font ${wrap ? "min-w-0 wrap-anywhere whitespace-pre-wrap" : "whitespace-pre"} ${located === start + index ? "bg-amber-800/30 underline decoration-amber-400 underline-offset-2" : ""}`}
          >
            {line || "\u00a0"}
          </div>
        ),
      )}
    </div>
  );
});
