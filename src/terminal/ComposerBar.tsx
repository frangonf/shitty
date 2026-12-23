import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { splitCommandAtCursor } from "@shittyui/core";
import type { RefreshBounds } from "./refreshBounds";

export type ComposerPhase = "idle" | "editing" | "running";

export interface ComposerBarProps {
  phase: ComposerPhase;
  command: string;
  cursorOffset: number;
  onFocus: () => void;
  onRun: () => void;
  onMove?: (delta: number) => void;
  onHistory?: (direction: "arrowUp" | "arrowDown") => void;
  onStop: () => void;
  onRefreshRegion?: ((region: RefreshBounds) => void) | undefined;
}

const PILL =
  "flex min-h-11 min-w-0 flex-1 touch-manipulation items-center gap-2 rounded-full bg-zinc-800 px-4 text-left active:bg-zinc-700";
const ACTION =
  "flex size-11 shrink-0 touch-manipulation items-center justify-center rounded-full text-lg font-semibold active:opacity-80";

/**
 * Docked chat-style composer. It mirrors the remote buffer instead of owning
 * one, so the transcript below never needs to be tapped to type. The hidden
 * terminal textarea remains the input method sink.
 */
export function ComposerBar({
  phase,
  command,
  cursorOffset,
  onFocus,
  onRun,
  onMove,
  onHistory,
  onStop,
  onRefreshRegion,
}: ComposerBarProps) {
  const [expanded, setExpanded] = useState(false);
  const caret = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const cursor = caret.current;
    const line = cursor?.parentElement;
    if (!cursor || !line) return;
    const reveal = () => {
      const bounds = line.getBoundingClientRect();
      const position = cursor.getBoundingClientRect();
      if (position.bottom > bounds.bottom)
        line.scrollTop += position.bottom - bounds.bottom;
      else if (position.top < bounds.top)
        line.scrollTop -= bounds.top - position.top;
      if (position.right > bounds.right)
        line.scrollLeft += position.right - bounds.right;
      else if (position.left < bounds.left)
        line.scrollLeft -= bounds.left - position.left;
    };
    reveal();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reveal);
    observer.observe(line);
    return () => observer.disconnect();
  }, [phase, command, cursorOffset, expanded]);
  const composer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (composer.current)
      onRefreshRegion?.(composer.current.getBoundingClientRect());
  }, [phase, command, cursorOffset, expanded, onRefreshRegion]);

  if (phase === "running") {
    return (
      <div
        ref={composer}
        className="border-t border-zinc-800 bg-zinc-900 px-2 py-2"
        role="group"
        aria-label="Command composer"
      >
        <div className="flex items-stretch gap-2">
          <button
            type="button"
            className={PILL}
            onMouseDown={(event) => event.preventDefault()}
            onClick={onFocus}
            aria-label="Focus the running command input"
          >
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full bg-amber-400 motion-safe:animate-pulse"
            />
            <span className="min-w-0 flex-1 truncate text-sm text-zinc-300">
              {command || "Command"} running…
            </span>
          </button>
          <button
            type="button"
            className={`${ACTION} bg-red-600 text-white`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={onStop}
            aria-label="Stop command"
          >
            ■
          </button>
        </div>
      </div>
    );
  }

  const { beforeCursor, afterCursor } =
    phase === "editing"
      ? splitCommandAtCursor(command, cursorOffset)
      : { beforeCursor: "", afterCursor: "" };

  return (
    <div
      ref={composer}
      className="border-t border-zinc-800 bg-zinc-900 px-2 py-2"
      role="group"
      aria-label="Command composer"
    >
      {expanded && phase === "editing" && (
        <div className="mb-1 flex gap-2 text-sm text-zinc-300">
          <button
            className="min-h-10 rounded bg-zinc-800 px-3"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onHistory?.("arrowUp")}
          >
            Older
          </button>
          <button
            className="min-h-10 rounded bg-zinc-800 px-3"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onHistory?.("arrowDown")}
          >
            Newer
          </button>
          <button
            className="min-h-10 rounded bg-zinc-800 px-3"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onMove?.(-1)}
          >
            ←
          </button>
          <button
            className="min-h-10 rounded bg-zinc-800 px-3"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onMove?.(1)}
          >
            →
          </button>
        </div>
      )}
      <div className="flex items-stretch gap-2">
        {phase === "editing" && (
          <button
            type="button"
            aria-label="Expand composer"
            aria-expanded={expanded}
            className="size-11 rounded-full border border-zinc-700"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? "−" : "+"}
          </button>
        )}
        <button
          type="button"
          className={expanded ? PILL + " rounded-lg" : PILL}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onFocus}
          aria-label="Focus the command composer"
        >
          <span aria-hidden="true" className="font-mono text-sm text-amber-400">
            ❯
          </span>
          {phase === "editing" ? (
            <code
              className={
                "terminal-font min-w-0 flex-1 text-sm text-zinc-100 " +
                (expanded
                  ? "max-h-[28vh] overflow-y-auto break-all whitespace-pre-wrap"
                  : "overflow-hidden whitespace-pre")
              }
              onClick={(event) => {
                if (!expanded || !onMove || !command) return;
                const point = document.caretPositionFromPoint?.(
                  event.clientX,
                  event.clientY,
                );
                if (
                  !point ||
                  point.offsetNode.nodeType !== Node.TEXT_NODE ||
                  !event.currentTarget.contains(point.offsetNode)
                )
                  return;
                const range = document.createRange();
                range.setStart(event.currentTarget, 0);
                range.setEnd(point.offsetNode, point.offset);
                const delta =
                  Array.from(range.toString()).length - cursorOffset;
                if (delta) onMove(delta);
              }}
            >
              <span data-composer-before-cursor>
                {expanded ? beforeCursor : beforeCursor.replaceAll("\n", "↵")}
              </span>
              <span
                ref={caret}
                aria-hidden="true"
                className="inline-block h-[1.05em] w-0.5 translate-y-[0.15em] bg-amber-300 motion-safe:animate-pulse"
              />
              <span className="text-zinc-500">
                {expanded ? afterCursor : afterCursor.replaceAll("\n", "↵")}
                {command === "" ? "type to run…" : ""}
              </span>
            </code>
          ) : (
            <span className="min-w-0 flex-1 truncate text-sm text-zinc-500">
              type a command…
            </span>
          )}
        </button>
        <button
          type="button"
          className={`${ACTION} bg-amber-500 text-zinc-950`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onRun}
          aria-label="Run command"
        >
          ↑
        </button>
      </div>
    </div>
  );
}
