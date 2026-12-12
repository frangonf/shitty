import { TerminalModeToggle } from "./TerminalModeToggle";
import { parseAppearance, type AppearancePreference } from "./appearance";
import type { LayoutOrientation } from "./headerVisibility";
import {
  parseKeyRowVisibility,
  type KeyRowVisibility,
} from "./keyRowVisibility";
import { parseDefaultView, type TerminalViewMode } from "./terminalViewMode";

export interface BooxRefreshSettings {
  fastScroll: boolean;
  regional: boolean;
  clean: boolean;
  onFastScroll: (enabled: boolean) => void;
  onRegional: (enabled: boolean) => void;
  onClean: (enabled: boolean) => void;
}

interface TerminalSettingsProps {
  session: {
    host: string;
    mode: TerminalViewMode;
    modeDisabled: boolean;
    onMode: (mode: TerminalViewMode) => void;
    onDisconnect: () => void;
  } | null;
  defaultView: TerminalViewMode;
  onDefaultView: (view: TerminalViewMode) => void;
  appearance: AppearancePreference;
  onAppearance: (appearance: AppearancePreference) => void;
  eInkHardware?: boolean | undefined;
  booxRefresh?: BooxRefreshSettings | undefined;
  onRefreshDisplay?: (() => void) | undefined;
  headerVisible: boolean;
  orientation: LayoutOrientation;
  keyRowVisibility: KeyRowVisibility;
  onKeyRowVisibility: (visibility: KeyRowVisibility) => void;
  onHeaderVisible: (visible: boolean) => void;
  onOpenSessions?: (() => void) | undefined;
  onMinimize?: (() => void) | undefined;
  onClose: () => void;
}

export function TerminalSettings({
  session,
  defaultView,
  onDefaultView,
  appearance,
  onAppearance,
  eInkHardware = false,
  booxRefresh,
  onRefreshDisplay,
  headerVisible,
  orientation,
  keyRowVisibility,
  onKeyRowVisibility,
  onHeaderVisible,
  onOpenSessions,
  onMinimize,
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
            {session && (
              <p className="truncate text-xs text-zinc-400">
                connected · {session.host}
              </p>
            )}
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

        {session && (
          <div className="flex items-center justify-between gap-3 border-t border-zinc-800 py-3">
            <div>
              <p className="text-sm font-medium">Presentation</p>
              <p className="text-xs text-zinc-500">
                Alternate-screen apps always use Terminal.
              </p>
            </div>
            <TerminalModeToggle
              mode={session.mode}
              disabled={session.modeDisabled}
              onMode={session.onMode}
            />
          </div>
        )}

        <label className="flex items-center justify-between gap-3 border-t border-zinc-800 py-3 text-sm font-medium">
          <span>Default view</span>
          <select
            aria-label="Default view"
            className="min-h-10 rounded border border-zinc-700 bg-zinc-950 px-2 text-sm text-zinc-100"
            value={defaultView}
            onChange={(event) =>
              onDefaultView(parseDefaultView(event.currentTarget.value))
            }
          >
            <option value="terminal">Terminal</option>
            <option value="blocks">ShittyUI</option>
          </select>
        </label>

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

        <label className="flex items-center justify-between gap-3 border-t border-zinc-800 py-3 text-sm font-medium">
          <span>Key row</span>
          <select
            aria-label="Key row"
            className="min-h-10 rounded border border-zinc-700 bg-zinc-950 px-2 text-sm text-zinc-100"
            value={keyRowVisibility}
            onChange={(event) =>
              onKeyRowVisibility(
                parseKeyRowVisibility(event.currentTarget.value),
              )
            }
          >
            <option value="always">Always</option>
            <option value="with-keyboard">With on-screen keyboard</option>
            <option value="never">Never</option>
          </select>
        </label>

        <label className="flex items-center justify-between gap-3 border-t border-zinc-800 py-3 text-sm font-medium">
          <span>Appearance</span>
          <select
            aria-label="Appearance"
            className="min-h-10 rounded border border-zinc-700 bg-zinc-950 px-2 text-sm text-zinc-100"
            value={appearance}
            onChange={(event) =>
              onAppearance(parseAppearance(event.currentTarget.value))
            }
          >
            <option value="system">System</option>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
            {eInkHardware || appearance === "eink" ? (
              <option value="eink">E-ink</option>
            ) : null}
          </select>
        </label>

        {booxRefresh && (
          <>
            <label className="flex min-h-11 items-center justify-between gap-3 border-t border-zinc-800 py-2 text-sm">
              Fast refresh while scrolling
              <input
                type="checkbox"
                aria-label="Fast refresh while scrolling"
                checked={booxRefresh.fastScroll}
                onChange={(event) =>
                  booxRefresh.onFastScroll(event.currentTarget.checked)
                }
              />
            </label>
            <label className="flex min-h-11 items-center justify-between gap-3 border-t border-zinc-800 py-2 text-sm">
              Regional refresh
              <input
                type="checkbox"
                aria-label="Regional refresh"
                checked={booxRefresh.regional}
                onChange={(event) =>
                  booxRefresh.onRegional(event.currentTarget.checked)
                }
              />
            </label>
            <label className="flex min-h-11 items-center justify-between gap-3 border-t border-zinc-800 py-2 text-sm">
              Clean refresh after large redraws
              <input
                type="checkbox"
                aria-label="Clean refresh after large redraws"
                checked={booxRefresh.clean}
                onChange={(event) =>
                  booxRefresh.onClean(event.currentTarget.checked)
                }
              />
            </label>
          </>
        )}

        {onRefreshDisplay && (
          <button
            type="button"
            className="mt-2 min-h-11 w-full rounded border border-zinc-700 px-3 text-sm font-medium text-zinc-200 active:bg-zinc-800"
            onClick={onRefreshDisplay}
          >
            Refresh display
          </button>
        )}
        {onOpenSessions && (
          <button
            type="button"
            className="mt-2 min-h-11 w-full rounded border border-zinc-700 px-3 text-sm font-medium text-zinc-200 active:bg-zinc-800"
            onClick={onOpenSessions}
          >
            Sessions
          </button>
        )}
        {onMinimize && (
          <button
            type="button"
            className="mt-2 min-h-11 w-full rounded border border-zinc-700 px-3 text-sm font-medium text-zinc-200 active:bg-zinc-800"
            onClick={onMinimize}
          >
            Minimize app
          </button>
        )}
        {session && (
          <button
            type="button"
            className="mt-2 min-h-11 w-full rounded border border-red-800 bg-red-950 px-3 text-sm font-medium text-red-200 active:bg-red-900"
            onClick={session.onDisconnect}
          >
            Disconnect
          </button>
        )}
      </section>
    </div>
  );
}
