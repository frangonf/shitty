import { Fragment, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { PottyJobs } from "../PottyJobs";
import { PortForwards } from "../PortForwards";
import { InstallKey } from "../InstallKey";
import type { SessionStatus } from "../sessionState";
import { TerminalModeToggle } from "./TerminalModeToggle";
import { ReaderExperiments } from "./ReaderExperiments";
import { SHITTY_UI_PREVIEW } from "./rendererFlags";
import { parseAppearance, type AppearancePreference } from "./appearance";
import {
  MAX_TERMINAL_FONT_SIZE,
  MIN_TERMINAL_FONT_SIZE,
  TERMINAL_FONT_SIZE,
} from "./terminalFont";
import type { LayoutOrientation } from "./headerVisibility";
import {
  parseKeyRowVisibility,
  type KeyRowVisibility,
} from "./keyRowVisibility";
import { parseDefaultView, type TerminalViewMode } from "./terminalViewMode";

import { ExtraKeysSettings } from "./ExtraKeysSettings";
import type { Shortcut } from "./shortcuts";

export interface BooxRefreshSettings {
  fastScroll: boolean;
  regional: boolean;
  clean: boolean;
  onFastScroll: (enabled: boolean) => void;
  onRegional: (enabled: boolean) => void;
  onClean: (enabled: boolean) => void;
}

interface TerminalSettingsProps {
  presentation: boolean;
  extraKeys?: Shortcut[];
  onExtraKeys?: (keys: Shortcut[]) => void;
  session: {
    sshReady?: boolean;
    local?: boolean;
    agent?: { active: boolean; open: (directory: string) => void } | undefined;
    install?: { sessionId: number; destination: string } | undefined;
    host: string;
    workspace?: string | null;
    sessionId?: number;
    stopRecovery: () => () => void;
    status: SessionStatus;
    mode: TerminalViewMode;
    modeDisabled: boolean;
    onMode: (mode: TerminalViewMode) => void;
    onDisconnect: () => void;
  } | null;
  defaultView: TerminalViewMode;
  onDefaultView: (view: TerminalViewMode) => void;
  fontSize: number;
  onFontSize: (size: number) => void;
  appearance: AppearancePreference;
  onAppearance: (appearance: AppearancePreference) => void;
  graphicsEnabled?: boolean;
  onGraphics?: ((enabled: boolean) => void) | undefined;
  eInkHardware?: boolean | undefined;
  booxRefresh?: BooxRefreshSettings | undefined;
  onRefreshDisplay?: (() => void) | undefined;
  headerVisible: boolean;
  orientation: LayoutOrientation;
  keyRowVisibility: KeyRowVisibility;
  onKeyRowVisibility: (visibility: KeyRowVisibility) => void;
  onHeaderVisible: (visible: boolean) => void;
  onOpenSessions?: (() => void) | undefined;
  onSelectText?: (() => void) | undefined;
  onMinimize?: (() => void) | undefined;
  onClose: () => void;
}

export function TerminalSettings({
  presentation,
  extraKeys = [],
  onExtraKeys,
  session,
  defaultView,
  onDefaultView,
  fontSize,
  onFontSize,
  appearance,
  onAppearance,
  graphicsEnabled = false,
  onGraphics,
  eInkHardware = false,
  booxRefresh,
  onRefreshDisplay,
  headerVisible,
  orientation,
  keyRowVisibility,
  onKeyRowVisibility,
  onHeaderVisible,
  onOpenSessions,
  onSelectText,
  onMinimize,
  onClose,
}: TerminalSettingsProps) {
  const [directory, setDirectory] = useState("");
  const sizeButton =
    "min-h-11 min-w-11 rounded border border-zinc-700 px-2 active:bg-zinc-800 disabled:opacity-50";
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
              <p className="text-xs break-all text-zinc-400">
                {session.status} · {session.host}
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

        {onSelectText && (
          <button
            type="button"
            className="mb-3 min-h-11 w-full rounded border border-zinc-700 text-sm active:bg-zinc-800"
            onClick={onSelectText}
          >
            Select terminal text
          </button>
        )}
        {presentation && session && (
          <div className="flex items-center justify-between gap-3 border-t border-zinc-800 py-3">
            <div>
              <p className="text-sm font-medium">Presentation</p>
              <p className="text-xs text-zinc-500">
                Full-screen programs keep their terminal grid.
              </p>
            </div>
            <TerminalModeToggle
              mode={session.mode}
              disabled={session.modeDisabled}
              onMode={session.onMode}
            />
          </div>
        )}

        {presentation && (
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
        )}
        {SHITTY_UI_PREVIEW && presentation && <ReaderExperiments />}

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

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 py-3 text-sm">
          <div>
            <p className="font-medium">Terminal font</p>
            <output
              className="text-zinc-300 tabular-nums"
              aria-label="Terminal font size"
            >
              {fontSize} px
            </output>
          </div>
          <div className="flex gap-1">
            <button
              type="button"
              className={sizeButton}
              disabled={fontSize <= MIN_TERMINAL_FONT_SIZE}
              aria-label="Decrease terminal font size"
              onClick={() => onFontSize(fontSize - 1)}
            >
              −
            </button>
            <button
              type="button"
              className={sizeButton}
              disabled={fontSize >= MAX_TERMINAL_FONT_SIZE}
              aria-label="Increase terminal font size"
              onClick={() => onFontSize(fontSize + 1)}
            >
              +
            </button>
            <button
              type="button"
              className={sizeButton}
              disabled={fontSize === TERMINAL_FONT_SIZE}
              aria-label="Reset terminal font size"
              onClick={() => onFontSize(TERMINAL_FONT_SIZE)}
            >
              Reset
            </button>
          </div>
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

        {onExtraKeys && (
          <ExtraKeysSettings keys={extraKeys} onChange={onExtraKeys} />
        )}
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

        {onGraphics && (
          <label className="flex min-h-11 items-center justify-between gap-3 border-t border-zinc-800 py-2 text-sm">
            <span>
              SSH terminal images{appearance === "eink" && " (off for E-ink)"}
            </span>
            <input
              type="checkbox"
              aria-label="SSH terminal images"
              checked={graphicsEnabled}
              disabled={appearance === "eink"}
              onChange={(event) => onGraphics(event.currentTarget.checked)}
            />
          </label>
        )}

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

        {session?.workspace && session.sessionId && (
          <Terminate
            stopRecovery={session.stopRecovery}
            name={session.workspace}
            sessionId={session.sessionId}
          />
        )}
        {session?.sshReady && session.sessionId !== undefined && (
          <Fragment key={session.sessionId}>
            <PortForwards sessionId={session.sessionId} />
            <PottyJobs sessionId={session.sessionId} />
          </Fragment>
        )}
        {session?.agent && (
          <details className="border-t border-zinc-800 py-2 text-sm">
            <summary className="py-3">Pi coding agent</summary>
            {!session.agent.active && (
              <>
                <p>
                  Start a new temporary Pi process over SSH. Pi can run tools
                  and change files with your account permissions without asking
                  first. Use a trusted project. Disconnecting ends the agent.
                </p>
                <input
                  aria-label="Remote project directory"
                  placeholder="Login directory"
                  className="my-2 min-h-11 w-full rounded bg-zinc-800 px-3"
                  value={directory}
                  onChange={(event) => setDirectory(event.target.value)}
                />
              </>
            )}
            <button
              className="min-h-11 w-full rounded bg-amber-600 text-zinc-950"
              onClick={() => session.agent?.open(directory)}
            >
              {session.agent.active ? "Return to Pi" : "Start remote Pi"}
            </button>
          </details>
        )}
        {session?.install && <InstallKey {...session.install} />}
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
            {session.local
              ? "End shell"
              : session.workspace
                ? "Detach"
                : "Disconnect"}
          </button>
        )}
      </section>
    </div>
  );
}

function Terminate({
  name,
  sessionId,
  stopRecovery,
}: {
  name: string;
  sessionId: number;
  stopRecovery: () => () => void;
}) {
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  return (
    <details className="my-2 text-sm">
      <summary className="py-3">End remote workspace {name}</summary>
      <p>
        This stops remote processes for all attached clients. Enter the
        workspace name to confirm.
      </p>
      <input
        aria-label="Confirm workspace name"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="min-h-11 w-full bg-zinc-900 p-2"
      />
      <button
        disabled={value !== name}
        className="min-h-11 text-red-300 disabled:opacity-50"
        onClick={() => {
          const resumeRecovery = stopRecovery();
          setValue("");
          void invoke("terminate_workspace", {
            sessionId,
            confirmedName: value,
          }).then(
            () => setNote("Workspace ended."),
            (reason) => {
              resumeRecovery();
              setNote(String(reason));
            },
          );
        }}
      >
        End workspace
      </button>
      <p role="status">{note}</p>
    </details>
  );
}
