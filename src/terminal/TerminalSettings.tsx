import { TerminalModeToggle } from "./TerminalModeToggle";
import type { LayoutOrientation } from "./headerVisibility";
import type { TerminalViewMode } from "./terminalViewMode";

interface TerminalSettingsProps {
  host: string;
  mode: TerminalViewMode;
  modeDisabled: boolean;
  headerVisible: boolean;
  orientation: LayoutOrientation;
  onMode: (mode: TerminalViewMode) => void;
  onHeaderVisible: (visible: boolean) => void;
  onDisconnect: () => void;
  onClose: () => void;
}

export function TerminalSettings({
  host,
  mode,
  modeDisabled,
  headerVisible,
  orientation,
  onMode,
  onHeaderVisible,
  onDisconnect,
  onClose,
}: TerminalSettingsProps) {
  const orientationLabel =
    orientation === "portrait" ? "Portrait preference" : "Landscape preference";

  return (
    <div
      className="absolute inset-0 z-20 flex items-end bg-black/60"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Terminal settings"
        className="max-h-[90%] w-full overflow-y-auto rounded-t-xl border border-zinc-700 bg-zinc-900 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-semibold">Settings</h2>
            <p className="truncate text-xs text-zinc-400">connected · {host}</p>
          </div>
          <button
            type="button"
            className="min-h-10 rounded border border-zinc-700 px-3 text-sm text-zinc-300 active:bg-zinc-800"
            onClick={onClose}
            autoFocus
          >
            Close
          </button>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-zinc-800 py-3">
          <div>
            <p className="text-sm font-medium">Presentation</p>
            <p className="text-xs text-zinc-500">
              Alternate-screen apps always use Terminal.
            </p>
          </div>
          <TerminalModeToggle
            mode={mode}
            disabled={modeDisabled}
            onMode={onMode}
          />
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-zinc-800 py-3">
          <div>
            <p className="text-sm font-medium">Top bar</p>
            <p className="text-xs text-zinc-500">{orientationLabel}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={headerVisible}
            className={`min-h-10 min-w-16 rounded border px-3 text-sm ${
              headerVisible
                ? "border-amber-500 bg-amber-600 text-zinc-950"
                : "border-zinc-700 bg-zinc-950 text-zinc-300"
            }`}
            onClick={() => onHeaderVisible(!headerVisible)}
          >
            {headerVisible ? "Shown" : "Hidden"}
          </button>
        </div>

        <button
          type="button"
          className="mt-2 min-h-11 w-full rounded border border-red-800 bg-red-950 px-3 text-sm font-medium text-red-200 active:bg-red-900"
          onClick={onDisconnect}
        >
          Disconnect
        </button>
      </section>
    </div>
  );
}
