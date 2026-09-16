import type { TerminalViewMode } from "./terminalViewMode";

interface TerminalModeToggleProps {
  mode: TerminalViewMode;
  disabled?: boolean;
  onMode: (mode: TerminalViewMode) => void;
}

const MODES: ReadonlyArray<{ mode: TerminalViewMode; label: string }> = [
  { mode: "blocks", label: "ShittyUI" },
  { mode: "terminal", label: "Terminal" },
];

export function TerminalModeToggle({
  mode,
  disabled = false,
  onMode,
}: TerminalModeToggleProps) {
  return (
    <div
      role="group"
      aria-label="Terminal presentation"
      className="flex shrink-0 rounded border border-zinc-700 bg-zinc-950 p-0.5"
    >
      {MODES.map((option) => {
        const selected = option.mode === mode;
        return (
          <button
            key={option.mode}
            type="button"
            aria-pressed={selected}
            disabled={disabled}
            className={`min-h-8 touch-manipulation rounded px-2 py-1 text-xs disabled:opacity-50 ${
              selected
                ? "bg-amber-600 text-zinc-950"
                : "text-zinc-400 active:bg-zinc-800"
            }`}
            onClick={() => onMode(option.mode)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
