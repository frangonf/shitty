import { type MouseEvent as ReactMouseEvent } from "react";

import {
  makeCharacterInput,
  makeKeyInput,
  type KeyInput,
  type KeyModifiers,
  type SpecialKeyKind,
} from "./terminalInput";

import { shortcuts, type Shortcut } from "./shortcuts";

interface KeyBarProps {
  extraKeys?: Shortcut[];
  modifiers: KeyModifiers;
  onToggleModifier: (modifier: "control" | "alt" | "shift") => void;
  onClearModifiers: () => void;
  onKey: (input: KeyInput) => void;
  onSelectText?: (() => void) | undefined;
  onOpenSettings: () => void;
}

export function KeyBar({
  extraKeys = [],
  modifiers,
  onToggleModifier,
  onClearModifiers,
  onKey,
  onSelectText,
  onOpenSettings,
}: KeyBarProps) {
  const { control, alt, shift } = modifiers;

  const send = (kind: SpecialKeyKind): void => {
    onKey(makeKeyInput(kind, modifiers));
    onClearModifiers();
  };

  const preserveInputFocus = (
    event: ReactMouseEvent<HTMLButtonElement>,
  ): void => event.preventDefault();

  const button =
    "min-h-11 min-w-11 shrink-0 rounded bg-zinc-800 px-2 py-2 font-mono text-sm text-zinc-200 active:bg-zinc-700 select-none";

  return (
    <div
      className="flex items-center gap-1 border-t border-zinc-800 bg-zinc-900 px-2 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))]"
      role="toolbar"
      aria-label="Terminal keys"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        <button
          type="button"
          className={`${button} ${control ? "bg-amber-600 text-white" : ""}`}
          aria-pressed={control}
          onMouseDown={preserveInputFocus}
          onClick={() => onToggleModifier("control")}
        >
          Ctrl
        </button>
        <button
          type="button"
          className={`${button} ${alt ? "bg-amber-600 text-white" : ""}`}
          aria-pressed={alt}
          onMouseDown={preserveInputFocus}
          onClick={() => onToggleModifier("alt")}
        >
          Alt
        </button>
        <button
          type="button"
          className={`${button} ${shift ? "bg-amber-600 text-white" : ""}`}
          aria-pressed={shift}
          onMouseDown={preserveInputFocus}
          onClick={() => onToggleModifier("shift")}
        >
          Shift
        </button>
        <button
          type="button"
          className={button}
          onMouseDown={preserveInputFocus}
          onClick={() => send("escape")}
        >
          Esc
        </button>
        <button
          type="button"
          className={button}
          onMouseDown={preserveInputFocus}
          onClick={() => send("tab")}
        >
          Tab
        </button>
        {extraKeys.map((name) => (
          <button
            type="button"
            className={button}
            key={name}
            onMouseDown={preserveInputFocus}
            onClick={() => {
              const key = shortcuts[name];
              // Keep a labelled chord exact. Plain extra keys accept the
              // same one-shot modifiers as the built-in navigation keys.
              const { control, alt, shift } = key.modifiers;
              onKey(control || alt || shift ? key : { ...key, modifiers });
              onClearModifiers();
            }}
          >
            {name}
          </button>
        ))}
        {onSelectText && (
          <button
            type="button"
            className={`${button} min-h-11`}
            aria-label="Select terminal text"
            onMouseDown={preserveInputFocus}
            onClick={onSelectText}
          >
            Select
          </button>
        )}
        <div className="min-w-2 flex-1" />
        {(
          [
            ["arrowLeft", "←", "Arrow left"],
            ["arrowDown", "↓", "Arrow down"],
            ["arrowUp", "↑", "Arrow up"],
            ["arrowRight", "→", "Arrow right"],
          ] as const
        ).map(([kind, label, ariaLabel]) => (
          <button
            key={kind}
            type="button"
            className={button}
            onMouseDown={preserveInputFocus}
            onClick={() => send(kind)}
            aria-label={ariaLabel}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          className={button}
          onMouseDown={preserveInputFocus}
          onClick={() => send("backspace")}
          aria-label="Backspace"
        >
          ⌫
        </button>
        <button
          type="button"
          className={button}
          onMouseDown={preserveInputFocus}
          onClick={() => send("enter")}
          aria-label="Enter"
        >
          ↵
        </button>
        <button
          type="button"
          className={button}
          onMouseDown={preserveInputFocus}
          onClick={() => onKey(makeCharacterInput("c", { control: true }))}
          aria-label="Ctrl+C"
        >
          ^C
        </button>
        <button
          type="button"
          className={`${button} border border-zinc-700`}
          onClick={onOpenSettings}
          aria-label="Settings"
          aria-haspopup="dialog"
        >
          ⚙
        </button>
      </div>
    </div>
  );
}
