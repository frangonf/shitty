import { useEffect, useRef } from "react";
import type { RefreshBounds } from "./booxRefresh";
import { splitCommandAtCursor } from "./semanticSnapshot";

export type ComposerPhase = "idle" | "editing" | "running";

export interface ComposerBarProps {
  phase: ComposerPhase;
  command: string;
  cursorOffset: number;
  onFocus: () => void;
  onRun: () => void;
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
  onStop,
  onRefreshRegion,
}: ComposerBarProps) {
  const composer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (composer.current)
      onRefreshRegion?.(composer.current.getBoundingClientRect());
  }, [phase, command, cursorOffset, onRefreshRegion]);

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
      <div className="flex items-stretch gap-2">
        <button
          type="button"
          className={PILL}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onFocus}
          aria-label="Focus the command composer"
        >
          <span aria-hidden="true" className="font-mono text-sm text-amber-400">
            ❯
          </span>
          {phase === "editing" ? (
            <code className="terminal-font min-w-0 flex-1 truncate text-sm text-zinc-100">
              <span data-composer-before-cursor>{beforeCursor}</span>
              <span
                aria-hidden="true"
                className="inline-block h-[1.05em] w-0.5 translate-y-[0.15em] bg-amber-300 motion-safe:animate-pulse"
              />
              <span className="text-zinc-500">
                {afterCursor}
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
