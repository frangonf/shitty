import { SHITTY_UI_PREVIEW } from "./terminal/rendererFlags";
import { NetBird } from "./NetBird";
import { demoTerminal } from "./tauriTerminal";
import { copyTextToClipboard } from "./terminal/clipboard";
import { ShittyUiPreview } from "./ShittyUiPreview";
import { makeKeyInput } from "./terminal/terminalInput";
import { invoke, isTauri } from "@tauri-apps/api/core";
import shittyLogo from "../src-tauri/icons/128x128.png";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type PointerEvent as ReactPointerEvent,
  type SetStateAction,
} from "react";

import { Agent } from "./Agent";
import { useAgents } from "./useAgents";
import { sessionHeaderLabel } from "./sessionHeader";
import { initialSessionState, type HostKeyPrompt } from "./sessionState";
import { ConversationFeed } from "./terminal/ConversationFeed";
import { ComposerBar } from "./terminal/ComposerBar";
import { loadShortcuts, shortcutStorageKey } from "./terminal/shortcuts";
import { KeyBar } from "./terminal/KeyBar";
import { getRendererFlag, RENDERER_FLAGS } from "./terminal/rendererFlags";
import { supportsTerminalImages } from "./terminal/terminalImages";
import {
  applyTheme,
  loadAppearance,
  readSystemLightTheme,
  resolveTheme,
  saveAppearance,
  subscribeToSystemTheme,
  type AppearancePreference,
  type TerminalTheme,
} from "./terminal/appearance";
import { useBooxRefresh, useCleanDisplayRefresh } from "./terminal/booxRefresh";
import { TerminalModeToggle } from "./terminal/TerminalModeToggle";
import {
  clampFontSize,
  loadTerminalFontSize,
  saveTerminalFontSize,
} from "./terminal/terminalFont";
import {
  TerminalSettings,
  type BooxRefreshSettings,
} from "./terminal/TerminalSettings";
import { TerminalInput } from "./terminal/TerminalInputView";
import { TerminalSelection } from "./terminal/TerminalSelection";
import type { Snapshot } from "./terminal/snapshot";
import { useTerminalSnapshots } from "./terminal/useTerminalSnapshots";
import { TerminalView } from "./terminal/TerminalView";
import {
  detectLayoutOrientation,
  isHeaderVisible,
  loadHeaderVisibilityPreferences,
  saveHeaderVisibilityPreferences,
  shouldShowTopBar,
  updateHeaderVisibility,
  type HeaderVisibilityPreferences,
} from "./terminal/headerVisibility";
import {
  KEY_ROW_VISIBILITY_STORAGE_KEY,
  parseKeyRowVisibility,
  readImeVisibility,
  subscribeToImeVisibility,
} from "./terminal/keyRowVisibility";
import { useTerminalActions } from "./terminal/useTerminalActions";
import {
  DEFAULT_VIEW_STORAGE_KEY,
  modeAfterHeaderSwipe,
  parseDefaultView,
  presentsShittyUiFeed,
  type TerminalViewMode,
} from "./terminal/terminalViewMode";
import { resolveTerminalViewport } from "./terminal/viewportLayout";
import {
  isCommandItem,
  liveSurface,
  runningCommandOwnsTerminal,
  type CommandItem,
  type ShittyUiSnapshot,
} from "@shittyui/core";
import {
  useSessionNavigation,
  type ConnectionRequest,
  type LiveSession,
  type LocalKind,
} from "./useSessionNavigation";
import { SavedServers } from "./SavedServers";
import { DEFAULT_GRID, deviceGrid, type GridDimensions } from "./connection";

/**
 * If integrated zsh launches but never confirms a first prompt, fall back to
 * the rigid Terminal presentation instead of fabricating a conversation. The
 * selected ShittyUI preference stays unchanged for future sessions.
 */
const SHITTY_UI_INTEGRATION_TIMEOUT_MS = 8_000;

function currentLayoutOrientation() {
  return detectLayoutOrientation(
    window.screen.orientation?.type,
    window.innerWidth,
    window.innerHeight,
  );
}

function loadStoredHeaderVisibility(): HeaderVisibilityPreferences {
  try {
    return loadHeaderVisibilityPreferences(window.localStorage);
  } catch {
    return {};
  }
}

/** The editing or running block the docked composer mirrors, if any. */
function activeComposerItem(
  snapshot: ShittyUiSnapshot | null,
): CommandItem | null {
  const items = snapshot?.items ?? [];
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item && isCommandItem(item) && item.phase !== "completed") return item;
  }
  return null;
}

function App() {
  const [booxFastScroll, setBooxFastScroll] = useState(() =>
    getRendererFlag("booxFastScroll"),
  );
  const [booxRegionalRefresh, setBooxRegionalRefresh] = useState(() =>
    getRendererFlag("booxRegionalRefresh"),
  );
  const [booxCleanRefresh, setBooxCleanRefresh] = useState(() =>
    getRendererFlag("booxCleanRefresh"),
  );
  useEffect(() => {
    try {
      window.localStorage.setItem(
        RENDERER_FLAGS.booxFastScroll.localStorageKey,
        booxFastScroll ? "1" : "0",
      );
      window.localStorage.setItem(
        RENDERER_FLAGS.booxRegionalRefresh.localStorageKey,
        booxRegionalRefresh ? "1" : "0",
      );
      window.localStorage.setItem(
        RENDERER_FLAGS.booxCleanRefresh.localStorageKey,
        booxCleanRefresh ? "1" : "0",
      );
    } catch {
      // The BOOX trials can still be toggled for this app run.
    }
  }, [booxFastScroll, booxRegionalRefresh, booxCleanRefresh]);
  const [appearance, setAppearance] = useState(() => {
    try {
      return loadAppearance(window.localStorage);
    } catch {
      return "system";
    }
  });
  const systemLight = useSyncExternalStore(
    subscribeToSystemTheme,
    readSystemLightTheme,
  );
  const theme = resolveTheme(appearance, systemLight);
  const [imagesSupported] = useState(supportsTerminalImages);
  const [imagesWanted, setImagesWanted] = useState(
    () => !getRendererFlag("disableImages"),
  );
  // A failed read stops images for this run. It never changes the preference.
  const [imagesFailed, setImagesFailed] = useState(false);
  const graphicsEnabled =
    imagesSupported && imagesWanted && !imagesFailed && theme !== "eink";
  const chooseImages = (enabled: boolean) => {
    setImagesFailed(false);
    setImagesWanted(enabled);
  };
  useEffect(() => {
    try {
      window.localStorage.setItem(
        RENDERER_FLAGS.disableImages.localStorageKey,
        imagesWanted ? "0" : "1",
      );
    } catch {
      // The current app run still honors the preference.
    }
  }, [imagesWanted]);
  useLayoutEffect(() => applyTheme(theme), [theme]);
  useEffect(() => {
    try {
      saveAppearance(window.localStorage, appearance);
    } catch {
      // Keep the preference usable for this app run if storage is denied.
    }
  }, [appearance]);
  const [defaultView, setDefaultView] = useState<TerminalViewMode>(() => {
    if (!SHITTY_UI_PREVIEW) return "terminal";
    try {
      return parseDefaultView(
        window.localStorage.getItem(DEFAULT_VIEW_STORAGE_KEY),
      );
    } catch {
      return parseDefaultView(null);
    }
  });
  useEffect(() => {
    if (!SHITTY_UI_PREVIEW) return;
    try {
      window.localStorage.setItem(DEFAULT_VIEW_STORAGE_KEY, defaultView);
    } catch {
      // Keep the preference usable for this app run if storage is denied.
    }
  }, [defaultView]);
  const agents = useAgents();
  const {
    screen,
    sessions,
    error,
    current,
    retry,
    cancelRetry,
    connecting,
    localKind,
    hasActiveSession,
    openSessions,
    navigate,
    updateSession,
    connect,
    disconnect,
    stopRecovery,
    minimize,
  } = useSessionNavigation(
    defaultView,
    agents.forget,
    theme,
    agents.view,
    graphicsEnabled,
  );
  const checkedStartupVault = useRef(false);
  const takeStartupUnlock = useCallback(() => {
    if (checkedStartupVault.current) return false;
    checkedStartupVault.current = true;
    return true;
  }, []);
  useEffect(() => {
    if (screen === "sessions") document.title = "Sessions — shitty";
  }, [screen]);

  if (retry)
    return (
      <main className="fixed inset-0 grid place-content-center gap-4 bg-zinc-950 p-4 text-zinc-100">
        <p role="status">Reconnecting to {retry.workspace}…</p>
        <button
          className="min-h-11 rounded border border-zinc-700"
          onClick={cancelRetry}
        >
          Cancel reconnect
        </button>
      </main>
    );
  if (screen === "sessions") {
    const entries = sessions.map((session) => {
      const address =
        "host" in session
          ? `${session.username}@${sessionHeaderLabel(session)}`
          : localName(session.transport);
      return { session, address, label: session.state.title || address };
    });
    return (
      <main className="fixed inset-0 flex min-h-0 flex-col bg-zinc-950 text-zinc-100">
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-800 px-3 py-2">
          {hasActiveSession && <SessionMinimizeButton onMinimize={minimize} />}
          <h1 className="mr-auto text-sm font-semibold">Sessions</h1>
          <button
            type="button"
            className="min-h-10 rounded bg-amber-600 px-3 text-sm font-medium text-zinc-950 active:bg-amber-500"
            onClick={() => navigate("connect")}
          >
            New connection
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          {localKind && (
            <LocalAction
              kind={localKind}
              disabled={connecting}
              onOpen={() =>
                void connect({ transport: localKind }, DEFAULT_GRID)
              }
            />
          )}
          {error && (
            <p role="alert" className="py-2 text-sm text-red-300">
              {error}
            </p>
          )}
          {connecting && (
            <p role="status" className="py-2 text-sm text-zinc-400">
              Opening connection…
            </p>
          )}
          {!connecting && sessions.length === 0 && (
            <p className="py-2 text-sm text-zinc-400">No active sessions</p>
          )}
          <ul className="divide-y divide-zinc-800">
            {entries.map(({ session, address, label }) => {
              const repeatedLabel = entries.some(
                (entry) =>
                  entry.session.id !== session.id && entry.label === label,
              );
              const number = repeatedLabel ? `Session ${session.id}` : null;
              const accessibleName = number ? `${label} · ${number}` : label;
              const end = !("host" in session)
                ? "End shell"
                : session.workspace
                  ? "Detach"
                  : "Disconnect";
              const pi = agents.states.get(session.id);
              const detailsId = `session-details-${session.id}`;
              const status = session.state.hostKeyPrompt
                ? "Verify host key"
                : session.state.status;
              return (
                <li key={session.id} className="flex items-center gap-3 py-2">
                  <button
                    type="button"
                    aria-label={accessibleName}
                    aria-describedby={detailsId}
                    className="min-h-11 min-w-0 flex-1 rounded px-2 text-left active:bg-zinc-800"
                    onClick={() => navigate(session.id)}
                  >
                    <span className="block truncate text-sm font-medium">
                      {label}
                    </span>
                    <span
                      id={detailsId}
                      className="block truncate text-xs text-zinc-400"
                    >
                      {number ? `${number} · ` : ""}
                      {session.state.title ? `${address} · ` : ""}
                      {status}
                      {session.transport === "mosh" &&
                        (session.state.moshWaiting
                          ? " · Mosh waiting"
                          : " · Mosh")}
                      {session.workspace ? " · " + session.workspace : ""}
                      {session.unread ? " · New output" : ""}
                    </span>
                  </button>
                  {pi && (
                    <button
                      className="min-h-11 rounded border border-amber-700 px-2 text-xs text-amber-400"
                      onClick={() => {
                        navigate(session.id);
                        agents.show(session.id);
                      }}
                    >
                      Pi · {pi.questions.length ? "Answer" : pi.phase}
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`${end} ${accessibleName}`}
                    className="min-h-11 shrink-0 rounded border border-zinc-700 px-2 text-xs text-zinc-300 active:bg-zinc-800"
                    onClick={() => disconnect(session.id)}
                  >
                    {end}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </main>
    );
  }

  if (current?.transport === "ssh" && agents.view === current.id)
    return (
      <Agent
        key={current.id}
        sessionId={current.id}
        destination={current.username + "@" + sessionHeaderLabel(current)}
        agents={agents}
      />
    );
  return (
    <TerminalWorkspace
      key={current?.id ?? "connect"}
      liveSession={current}
      localKind={localKind}
      agent={current ? agents.states.get(current.id) : undefined}
      openAgent={(directory) => {
        if (current) void agents.open(current.id, directory);
      }}
      error={error}
      connecting={connecting}
      defaultView={defaultView}
      onDefaultView={setDefaultView}
      theme={theme}
      graphicsEnabled={graphicsEnabled}
      onGraphics={imagesSupported ? chooseImages : undefined}
      onImageFailure={() => setImagesFailed(true)}
      appearance={appearance}
      onAppearance={setAppearance}
      booxRefresh={{
        fastScroll: booxFastScroll,
        regional: booxRegionalRefresh,
        clean: booxCleanRefresh,
        onFastScroll: setBooxFastScroll,
        onRegional: setBooxRegionalRefresh,
        onClean: setBooxCleanRefresh,
      }}
      onConnect={connect}
      takeStartupUnlock={takeStartupUnlock}
      onOpenSessions={sessions.length || connecting ? openSessions : undefined}
      onMinimize={hasActiveSession ? minimize : undefined}
      onDisconnect={disconnect}
      stopRecovery={stopRecovery}
      onViewMode={(mode) => {
        if (current)
          updateSession(current.id, (session) => ({
            ...session,
            viewMode:
              typeof mode === "function" ? mode(session.viewMode) : mode,
          }));
      }}
      onHostKeyDecision={(prompt) => {
        if (current)
          updateSession(current.id, (session) =>
            session.state.hostKeyPrompt === prompt
              ? { ...session, state: { ...session.state, hostKeyPrompt: null } }
              : session,
          );
      }}
    />
  );
}

function SessionMinimizeButton({ onMinimize }: { onMinimize: () => void }) {
  return (
    <button
      type="button"
      aria-label="Minimize app"
      title="Minimize app"
      className="grid size-12 shrink-0 touch-manipulation place-items-center rounded active:bg-zinc-800"
      onClick={onMinimize}
    >
      <img src={shittyLogo} alt="" className="size-8" />
    </button>
  );
}

const localName = (kind: LocalKind) =>
  kind === "termux" ? "Termux shell" : "Local shell";

function LocalAction({
  kind,
  disabled,
  onOpen,
}: {
  kind: LocalKind;
  disabled: boolean;
  onOpen: () => void;
}) {
  const action = (
    <button
      type="button"
      className="my-2 min-h-11 w-full rounded border border-zinc-700 px-3 text-left text-sm text-zinc-200 active:bg-zinc-800 disabled:opacity-50"
      disabled={disabled}
      onClick={onOpen}
    >
      {kind === "termux" ? "Open Termux shell" : "Open local shell"}
    </button>
  );
  if (kind === "desktop") return action;
  return (
    <details className="max-h-52 overflow-y-auto py-1 text-sm">
      <summary className="py-2">Local shell with Termux</summary>
      <p className="text-zinc-300">
        This gives Shitty permission to run commands as your Termux account. In
        a trusted Termux installation, run <code>pkg install python</code>, set{" "}
        <code>allow-external-apps=true</code> in{" "}
        <code>~/.termux/termux.properties</code> and run{" "}
        <code>termux-reload-settings</code>.
      </p>
      {action}
    </details>
  );
}

interface TerminalWorkspaceProps {
  agent: import("./agentState").AgentState | undefined;
  openAgent: (directory: string) => void;
  liveSession: LiveSession | null;
  localKind: LocalKind | null;
  error: string | null;
  connecting: boolean;
  defaultView: TerminalViewMode;
  onDefaultView: (view: TerminalViewMode) => void;
  theme: TerminalTheme;
  graphicsEnabled: boolean;
  onGraphics: ((enabled: boolean) => void) | undefined;
  onImageFailure: () => void;
  appearance: AppearancePreference;
  onAppearance: (appearance: AppearancePreference) => void;
  booxRefresh: BooxRefreshSettings;
  takeStartupUnlock: () => boolean;
  onConnect: (
    options: ConnectionRequest,
    grid: GridDimensions,
  ) => Promise<void>;
  onOpenSessions: (() => void) | undefined;
  onMinimize: (() => void) | undefined;
  onDisconnect: (sessionId: number) => void;
  stopRecovery: (sessionId: number) => () => void;
  onViewMode: Dispatch<SetStateAction<TerminalViewMode>>;
  onHostKeyDecision: (prompt: HostKeyPrompt) => void;
}

function TerminalWorkspace({
  liveSession,
  localKind,
  agent,
  openAgent,
  error,
  connecting,
  defaultView,
  onDefaultView,
  theme,
  graphicsEnabled,
  onGraphics,
  onImageFailure,
  appearance,
  onAppearance,
  booxRefresh,
  onConnect,
  takeStartupUnlock,
  onOpenSessions,
  onMinimize,
  onDisconnect,
  stopRecovery,
  onViewMode: setViewMode,
  onHostKeyDecision,
}: TerminalWorkspaceProps) {
  const viewMode = liveSession?.viewMode ?? defaultView;
  const legacyLiveLayout = useMemo(
    () => getRendererFlag("legacyLiveLayout"),
    [],
  );

  const sessionId = liveSession?.id ?? null;
  const local = liveSession !== null && !("host" in liveSession);
  const name = local
    ? localName(liveSession.transport)
    : liveSession
      ? sessionHeaderLabel(liveSession)
      : "";
  const [preview, setPreview] = useState(false);
  const connectedAt = liveSession?.connectedAt;
  const session = liveSession?.state ?? initialSessionState;
  const withFeed =
    SHITTY_UI_PREVIEW &&
    session.shittyUiAvailable !== false &&
    liveSession?.transport === "ssh";
  const terminal = liveSession?.terminal ?? demoTerminal;
  const host = useMemo(() => {
    if (withFeed || !terminal.readFeed) return terminal;
    const classic = { ...terminal };
    delete classic.readFeed;
    return classic;
  }, [terminal, withFeed]);
  const [workspace, setWorkspace] = useState("");
  const [mosh, setMosh] = useState(false);
  const target = mosh ? { transport: "mosh" as const } : { workspace };
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [selection, setSelection] = useState<Snapshot | null>(null);
  const [displayRefreshAvailable, setDisplayRefreshAvailable] = useState(false);
  const eInkPreview = useMemo(() => getRendererFlag("eInkPreview"), []);
  const eInkAvailable = displayRefreshAvailable || eInkPreview;
  const refreshingDisplay = useRef(false);
  const [integrationWaitElapsed, setIntegrationWaitElapsed] = useState(false);
  const [fontSize, setFontSize] = useState(loadTerminalFontSize);
  const changeFontSize = (next: number) => {
    const size = clampFontSize(next);
    setFontSize(size);
    saveTerminalFontSize(size);
  };
  const [layoutOrientation, setLayoutOrientation] = useState(
    currentLayoutOrientation,
  );
  const [headerVisibility, setHeaderVisibility] =
    useState<HeaderVisibilityPreferences>(loadStoredHeaderVisibility);
  const [extraKeys, setExtraKeys] = useState(loadShortcuts);
  const [keyRowVisibility, setKeyRowVisibility] = useState(() => {
    try {
      return parseKeyRowVisibility(
        window.localStorage.getItem(KEY_ROW_VISIBILITY_STORAGE_KEY),
      );
    } catch {
      return "always";
    }
  });
  const imeVisible = useSyncExternalStore(
    subscribeToImeVisibility,
    readImeVisibility,
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const connectError = actionError ?? session.error ?? error;
  const [toast, setToast] = useState<string | null>(null);
  const seenBell = useRef(session.bellCount);
  const seenClipboardDenial = useRef(session.clipboardDeniedCount);
  const [viewport, setViewport] = useState(() =>
    isTauri()
      ? null
      : resolveTerminalViewport(window.visualViewport, window.innerHeight),
  );
  const grid = useRef(deviceGrid(DEFAULT_GRID, window.devicePixelRatio || 1));
  const [gridDimensions, setGridDimensions] =
    useState<GridDimensions>(DEFAULT_GRID);
  const headerSwipe = useRef<{
    pointerId: number;
    x: number;
    y: number;
  } | null>(null);
  const {
    feedFailed,
    snapshot,
    images,
    uiSnapshot,
    uiSnapshotRef,
    rendererMetrics,
    liveVtFrame,
  } = useTerminalSnapshots(
    host,
    session,
    viewMode === "blocks" && !!host.readFeed,
    setActionError,
    graphicsEnabled,
    onImageFailure,
  );
  const hasSession = sessionId !== null;
  const connected = session.status === "connected";
  const inputReady =
    connected &&
    !!host.controls &&
    !session.hostKeyPrompt &&
    !session.moshWaiting;
  const alternateScreen = snapshot?.altScreen === true;
  const selectedHeaderVisible = isHeaderVisible(
    layoutOrientation,
    headerVisibility,
  );
  const showTopBar = shouldShowTopBar(
    hasSession,
    layoutOrientation,
    headerVisibility,
  );
  const showKeyRow =
    inputReady &&
    (keyRowVisibility === "always" ||
      (keyRowVisibility === "with-keyboard" && imeVisible));
  const integrationActive = uiSnapshot?.integration === "active";
  useEffect(() => {
    if (!withFeed || connectedAt == null || integrationActive) return;
    const timer = window.setTimeout(
      () => setIntegrationWaitElapsed(true),
      Math.max(
        0,
        connectedAt + SHITTY_UI_INTEGRATION_TIMEOUT_MS - performance.now(),
      ),
    );
    return () => window.clearTimeout(timer);
  }, [integrationActive, connectedAt, withFeed]);
  const integrationTimedOut = !integrationActive && integrationWaitElapsed;

  const feedAvailable = presentsShittyUiFeed(
    "blocks",
    alternateScreen,
    !!host.readFeed && !feedFailed && uiSnapshot?.integration !== "unavailable",
    integrationTimedOut,
  );
  const surface = liveSurface(feedAvailable ? uiSnapshot : null, snapshot);
  const modeDisabled =
    local ||
    !SHITTY_UI_PREVIEW ||
    !!snapshot?.images.length ||
    (!feedAvailable && (legacyLiveLayout || !snapshot));
  const showingShittyUi = viewMode === "blocks" && !modeDisabled;
  const feedPresented =
    showingShittyUi &&
    feedAvailable &&
    (legacyLiveLayout || surface !== "grid");
  const htmlScreen = showingShittyUi && !feedPresented;
  const presentedViewMode = showingShittyUi ? "blocks" : "terminal";
  const appendOnlyInput = htmlScreen || runningCommandOwnsTerminal(uiSnapshot);
  const {
    terminalInput,
    feed,
    keyModifiers,
    sendKey,
    sendBarKey,
    sendInputNewline,
    submitCommand,
    moveCursor,
    stopCommand,
    toggleKeyModifier,
    clearKeyModifiers,
    sendText,
    sendPaste,
    reuseCommand,
    insertCompletion,
    sendMouse,
    scrollTerminal,
    scrollTerminalToBottom,
  } = useTerminalActions(
    inputReady && host.controls ? host.controls : null,
    feedPresented,
    uiSnapshotRef,
    setActionError,
  );
  const composerItem = activeComposerItem(uiSnapshot);
  const composerPhase =
    composerItem === null
      ? "idle"
      : composerItem.phase === "running"
        ? "running"
        : "editing";

  const activeWorkspace = useRef(true);
  useEffect(() => {
    activeWorkspace.current = true;
    return () => {
      activeWorkspace.current = false;
    };
  }, []);

  const { fastScroll, regional, clean } = booxRefresh;
  const refreshAvailable =
    displayRefreshAvailable && connected && !settingsOpen;
  const { reportScroll, reportRegion } = useBooxRefresh(
    refreshAvailable && fastScroll,
    refreshAvailable && regional,
  );
  useCleanDisplayRefresh(refreshAvailable && clean, snapshot, uiSnapshot);

  useEffect(() => {
    // Resolve at startup so the Appearance label is already correct when the
    // settings sheet opens.
    // Support cannot disappear while the app runs, so a later failed query must
    // not hide the controls. Ask again on reopening only while it is unknown.
    if (!isTauri() || displayRefreshAvailable) return;
    let active = true;
    void invoke<boolean>("display_refresh_available")
      .catch(() => false)
      .then((available) => {
        if (active && available === true) setDisplayRefreshAvailable(true);
      });
    return () => {
      active = false;
    };
  }, [settingsOpen, displayRefreshAvailable]);

  useEffect(() => {
    const onBack = (event: Event): void => {
      if (event.defaultPrevented) return;
      if (selection) {
        setSelection(null);
      } else if (settingsOpen) {
        setSettingsOpen(false);
      } else if (onOpenSessions) {
        onOpenSessions();
      } else {
        return;
      }
      event.preventDefault();
    };
    window.addEventListener("shitty:back", onBack);
    return () => window.removeEventListener("shitty:back", onBack);
  }, [onOpenSessions, settingsOpen, selection]);

  useEffect(() => {
    if (seenBell.current === session.bellCount) return;
    seenBell.current = session.bellCount;
    navigator.vibrate?.(30);
  }, [session.bellCount]);

  useEffect(() => {
    if (seenClipboardDenial.current === session.clipboardDeniedCount) return;
    const frame = requestAnimationFrame(() => {
      seenClipboardDenial.current = session.clipboardDeniedCount;
      setToast("Remote clipboard write blocked by policy.");
    });
    return () => cancelAnimationFrame(frame);
  }, [session.clipboardDeniedCount]);

  useEffect(() => {
    if (toast === null) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const update = (): void => setLayoutOrientation(currentLayoutOrientation());
    const orientation = window.screen.orientation;
    orientation?.addEventListener("change", update);
    window.addEventListener("orientationchange", update);
    return () => {
      orientation?.removeEventListener("change", update);
      window.removeEventListener("orientationchange", update);
    };
  }, []);

  useEffect(() => {
    try {
      saveHeaderVisibilityPreferences(window.localStorage, headerVisibility);
    } catch {
      // A denied WebView store must not block the terminal.
    }
  }, [headerVisibility]);

  useEffect(() => {
    try {
      window.localStorage.setItem(shortcutStorageKey, extraKeys.join(","));
      window.localStorage.setItem(
        KEY_ROW_VISIBILITY_STORAGE_KEY,
        keyRowVisibility,
      );
    } catch {
      // A denied WebView store must not block the terminal.
    }
  }, [keyRowVisibility, extraKeys]);

  useEffect(() => {
    if (keyRowVisibility !== "with-keyboard") return;
    return subscribeToImeVisibility(() => {
      if (!readImeVisibility()) clearKeyModifiers();
    });
  }, [keyRowVisibility, clearKeyModifiers]);

  useEffect(() => {
    document.getElementById("splash")?.remove();
  }, []);

  useEffect(() => {
    if (isTauri()) return;
    let animationFrame = 0;
    const update = (): void => {
      cancelAnimationFrame(animationFrame);
      animationFrame = requestAnimationFrame(() => {
        const next = resolveTerminalViewport(
          window.visualViewport,
          window.innerHeight,
        );
        setViewport((current) =>
          current?.height === next.height && current.top === next.top
            ? current
            : next,
        );
      });
    };
    window.visualViewport?.addEventListener("resize", update);
    window.visualViewport?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    update();
    return () => {
      window.visualViewport?.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      cancelAnimationFrame(animationFrame);
    };
  }, []);

  useEffect(() => {
    document.title =
      session.title === "" ? "shitty" : `${session.title} — shitty`;
  }, [session.title]);

  useEffect(() => {
    const controls = host.controls;
    if (!inputReady || !controls) return;
    const reportFocus = (focused: boolean): void => {
      void controls
        .focus(focused)
        .catch((error) => setActionError(String(error)));
    };
    const gained = (): void => reportFocus(true);
    const lost = (): void => reportFocus(false);
    window.addEventListener("focus", gained);
    window.addEventListener("blur", lost);
    reportFocus(document.hasFocus());
    return () => {
      window.removeEventListener("focus", gained);
      window.removeEventListener("blur", lost);
      reportFocus(false);
    };
  }, [inputReady, host]);

  const onGridSize = useCallback(
    (dimensions: GridDimensions, pixels: GridDimensions): void => {
      grid.current = pixels;
      setGridDimensions((current) =>
        current.rows === dimensions.rows &&
        current.cols === dimensions.cols &&
        current.cellWidth === dimensions.cellWidth &&
        current.cellHeight === dimensions.cellHeight
          ? current
          : dimensions,
      );
      void host.controls
        ?.resize(pixels)
        .catch((error) => setActionError(String(error)));
    },
    [host],
  );

  const disconnect = (): void => {
    if (sessionId !== null) onDisconnect(sessionId);
  };

  const decideHostKey = (accept: boolean): void => {
    const prompt = session.hostKeyPrompt;
    if (sessionId === null || prompt === null) return;
    void invoke("session_host_key_decision", { sessionId, accept })
      .then(() => onHostKeyDecision(prompt))
      .catch((error) => setActionError(String(error)));
  };

  const setCurrentHeaderVisibility = (visible: boolean): void => {
    setHeaderVisibility((current) =>
      updateHeaderVisibility(current, layoutOrientation, visible),
    );
  };

  const refreshDisplay = (): void => {
    if (refreshingDisplay.current) return;
    refreshingDisplay.current = true;
    setSettingsOpen(false);
    // Present the workspace again before asking Android to refresh the panel.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!activeWorkspace.current) return;
        void invoke("refresh_display")
          .catch(() => {
            if (activeWorkspace.current)
              setToast("Could not refresh the display.");
          })
          .finally(() => {
            refreshingDisplay.current = false;
          });
      });
    });
  };

  const beginHeaderSwipe = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!connected || modeDisabled || event.pointerType !== "touch") return;
    headerSwipe.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const finishHeaderSwipe = (
    event: ReactPointerEvent<HTMLDivElement>,
  ): void => {
    const started = headerSwipe.current;
    headerSwipe.current = null;
    if (!started || started.pointerId !== event.pointerId) return;
    setViewMode((current) =>
      modeAfterHeaderSwipe(
        current,
        started.x,
        started.y,
        event.clientX,
        event.clientY,
      ),
    );
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  if (SHITTY_UI_PREVIEW && preview)
    return <ShittyUiPreview onClose={() => setPreview(false)} />;
  // Keep the frame under the user's finger stable while the session keeps
  // pulling output. The live input and pointer handlers stay unmounted here.
  if (selection && inputReady)
    return (
      <TerminalSelection
        snapshot={selection}
        cellWidth={gridDimensions.cellWidth}
        cellHeight={gridDimensions.cellHeight}
        theme={theme}
        onClose={(copied) => {
          setSelection(null);
          if (copied) setToast("Copied to clipboard.");
        }}
      />
    );
  const selectText =
    inputReady && snapshot && !showingShittyUi
      ? () => {
          clearKeyModifiers();
          setSettingsOpen(false);
          setSelection(snapshot);
        }
      : undefined;
  const settingsButton = (
    <button
      type="button"
      aria-label="Settings"
      aria-haspopup="dialog"
      className={`min-h-11 min-w-11 touch-manipulation rounded border border-zinc-700 bg-zinc-950 text-zinc-300 active:bg-zinc-800 ${showTopBar ? "" : "absolute top-2 right-2 z-10"}`}
      onClick={() => setSettingsOpen(true)}
    >
      ⚙
    </button>
  );

  return (
    <main
      className="group fixed inset-0 flex min-h-0 flex-col overflow-clip bg-zinc-950 text-zinc-100"
      style={
        viewport ? { height: viewport.height, top: viewport.top } : undefined
      }
    >
      {showTopBar && (
        <header className="flex shrink-0 items-center gap-1 border-b border-zinc-800 px-1 py-0.5 sm:gap-2 sm:px-2">
          {onMinimize && <SessionMinimizeButton onMinimize={onMinimize} />}
          <div
            className="flex min-w-0 flex-1 touch-pan-y items-baseline gap-2 select-none"
            title={
              SHITTY_UI_PREVIEW && !local
                ? "Swipe horizontally to switch terminal presentation"
                : undefined
            }
            onPointerDown={beginHeaderSwipe}
            onPointerUp={finishHeaderSwipe}
            onPointerCancel={() => {
              headerSwipe.current = null;
            }}
          >
            {liveSession ? (
              <h1 className="min-w-0 text-sm font-semibold" title={name}>
                <span className="block truncate">{name}</span>
                <span className="block truncate text-xs font-normal text-zinc-400">
                  {local ? "This device" : liveSession.username} ·{" "}
                  {liveSession.transport === "mosh" && "Mosh · "}
                  {session.status}
                </span>
              </h1>
            ) : (
              <>
                <h1 className="shrink-0 text-sm font-semibold">shitty</h1>
                <p className="truncate text-xs text-zinc-400">
                  {localKind
                    ? "Local and SSH terminals"
                    : "mobile SSH terminal"}
                </p>
              </>
            )}
          </div>
          {SHITTY_UI_PREVIEW && !isTauri() && (
            <button
              className="min-h-11 rounded border border-amber-700 px-2 text-sm text-amber-300"
              onClick={() => setPreview(true)}
            >
              Preview ShittyUI
            </button>
          )}
          {connected && agent && agent.phase !== "closed" && (
            <button
              className="min-h-11 rounded border border-amber-700 px-2 text-xs text-amber-400"
              onClick={() => openAgent(agent.directory)}
            >
              Pi · {agent.questions.length ? "Answer" : agent.phase}
            </button>
          )}
          {SHITTY_UI_PREVIEW && connected && !local && (
            <>
              <button
                type="button"
                className="min-h-11 shrink-0 rounded border border-zinc-700 px-2 text-xs disabled:opacity-60 sm:hidden"
                disabled={modeDisabled}
                aria-label={
                  modeDisabled
                    ? "Terminal"
                    : showingShittyUi
                      ? "ShittyUI, switch to Terminal"
                      : "Terminal, switch to ShittyUI"
                }
                onClick={() =>
                  setViewMode(showingShittyUi ? "terminal" : "blocks")
                }
              >
                {showingShittyUi ? "ShittyUI" : "Terminal"}
              </button>
              <div className="hidden sm:block">
                <TerminalModeToggle
                  mode={presentedViewMode}
                  disabled={modeDisabled}
                  onMode={setViewMode}
                />
              </div>
            </>
          )}
          {onOpenSessions && (
            <button
              type="button"
              className="min-h-11 shrink-0 touch-manipulation rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 active:bg-zinc-800"
              onClick={onOpenSessions}
            >
              Sessions
            </button>
          )}
          {!showKeyRow && settingsButton}
        </header>
      )}
      {!showTopBar && !showKeyRow && settingsButton}

      <div className="relative flex min-h-0 flex-1 flex-col overflow-clip group-has-[[data-saved-servers]]:hidden">
        <TerminalView
          snapshot={snapshot}
          images={images}
          htmlGrid={htmlScreen ? gridDimensions : null}
          inactive={hasSession && (!inputReady || feedPresented)}
          theme={theme}
          fontSize={fontSize}
          onFontSize={
            inputReady && !showingShittyUi ? changeFontSize : undefined
          }
          onGridSize={onGridSize}
          onFocusInput={() => terminalInput.current?.focus()}
          onMouse={(input) => {
            if (
              input.action === "press" &&
              (input.button === "four" || input.button === "five")
            )
              reportScroll?.();
            sendMouse(input);
          }}
          onScroll={(deltaRows) => {
            reportScroll?.();
            scrollTerminal(deltaRows);
          }}
          onRefreshRegion={feedPresented ? undefined : reportRegion}
        />
        {session.moshWaiting && (
          <p
            role="status"
            className="absolute inset-x-0 top-0 z-10 bg-amber-950 p-2 text-center text-sm text-amber-300"
          >
            Waiting for Mosh server… Input paused.
          </p>
        )}
        {hasSession && !connected && (
          <p
            role="status"
            className="absolute inset-0 grid place-items-center text-sm text-zinc-300"
          >
            {session.status === "authenticating"
              ? "Authenticating…"
              : "Connecting…"}
          </p>
        )}
        {SHITTY_UI_PREVIEW && connected && !local && (
          <div
            className={
              feedPresented ? "absolute inset-0" : "invisible absolute inset-0"
            }
            aria-hidden={!feedPresented}
            onScrollCapture={feedPresented ? reportScroll : undefined}
          >
            <ConversationFeed
              presented={feedPresented}
              memory={liveSession?.memory}
              ref={feed}
              snapshot={uiSnapshot}
              theme={theme}
              liveVtFrame={feedPresented ? liveVtFrame : null}
              cellWidth={gridDimensions.cellWidth}
              cellHeight={gridDimensions.cellHeight}
              fontSize={fontSize}
              rendererMetrics={rendererMetrics}
              onFocusInput={() => terminalInput.current?.focus()}
              onReuseCommand={reuseCommand}
              onInsertCompletion={insertCompletion}
              onCopy={copyTextToClipboard}
              onShare={host.shareResult}
              onRefreshRegion={feedPresented ? reportRegion : undefined}
            />
          </div>
        )}
        {toast && (
          <div className="pointer-events-none absolute inset-x-0 bottom-2 z-20 flex justify-center px-3">
            <p className="rounded-full bg-zinc-800/95 px-4 py-2 text-xs text-zinc-200 shadow-lg">
              {toast}
            </p>
          </div>
        )}
        {connected &&
          !feedPresented &&
          !alternateScreen &&
          snapshot !== null &&
          !snapshot.atBottom && (
            <div className="pointer-events-none absolute inset-x-0 bottom-2 z-20 flex justify-end px-2">
              <button
                type="button"
                className="pointer-events-auto min-h-8 touch-manipulation rounded border border-zinc-700 bg-zinc-900/90 px-2 py-1 text-xs font-semibold text-zinc-200 active:bg-zinc-800"
                aria-label="Jump to latest"
                onMouseDown={(event) => event.preventDefault()}
                onClick={scrollTerminalToBottom}
              >
                Jump to latest
              </button>
            </div>
          )}
      </div>

      {connectError && (
        <div className="border-t border-red-900 bg-red-950 px-3 py-2 text-sm text-red-200">
          {connectError}
        </div>
      )}

      {SHITTY_UI_PREVIEW && inputReady && feedPresented && (
        <ComposerBar
          phase={composerPhase}
          command={composerItem?.command ?? ""}
          cursorOffset={composerItem?.cursorOffset ?? 0}
          onFocus={() => terminalInput.current?.focus()}
          onRun={submitCommand}
          onMove={(delta) => void moveCursor(delta)}
          onHistory={(direction) => sendBarKey(makeKeyInput(direction))}
          onStop={stopCommand}
          onRefreshRegion={reportRegion}
        />
      )}

      {showKeyRow && (
        <KeyBar
          extraKeys={extraKeys}
          modifiers={keyModifiers}
          onToggleModifier={toggleKeyModifier}
          onClearModifiers={clearKeyModifiers}
          onKey={sendBarKey}
          onSelectText={selectText}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}
      {!hasSession && (
        <>
          {localKind && (
            <div className="shrink-0 border-t border-zinc-800 px-3">
              <LocalAction
                kind={localKind}
                disabled={settingsOpen || connecting}
                onOpen={() =>
                  void onConnect({ transport: localKind }, grid.current)
                }
              />
            </div>
          )}
          <details className="shrink-0 border-t border-zinc-800 px-3 py-1 text-sm">
            <summary className="py-2">
              {mosh
                ? "Session · Mosh"
                : workspace
                  ? "Persistent · " + workspace
                  : "Session · ordinary SSH"}
            </summary>
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                checked={mosh}
                disabled={connecting}
                onChange={(event) => setMosh(event.target.checked)}
              />
              Mosh roaming (experimental)
            </label>
            {mosh ? (
              <p className="py-2 text-xs text-zinc-400">
                Requires mosh-server and UDP ports 60000–61000. Terminal only.
                Keeps a live session across network changes until the app exits.
              </p>
            ) : (
              <>
                <input
                  aria-label="Remote workspace"
                  placeholder="Optional zmx workspace name"
                  className="min-h-11 w-full rounded border border-zinc-700 px-3"
                  value={workspace}
                  maxLength={48}
                  onChange={(event) => setWorkspace(event.target.value)}
                />
                <p className="py-2 text-xs text-zinc-400">
                  Use the same name to reattach after closing the app. Requires
                  remote zmx. Uses Terminal. Saved logins can reconnect after
                  connection loss. Clear for ordinary SSH.
                </p>
              </>
            )}
          </details>
          <NetBird disabled={settingsOpen || connecting}>
            <SavedServers
              takeStartupUnlock={takeStartupUnlock}
              disabled={settingsOpen || connecting}
              onConnect={(options) =>
                onConnect({ ...options, ...target }, grid.current)
              }
              onConnectProfile={(profile, secret) =>
                onConnect({ profile, secret, ...target }, grid.current)
              }
            />
          </NetBird>
        </>
      )}

      {settingsOpen && (
        <TerminalSettings
          presentation={SHITTY_UI_PREVIEW && !local}
          extraKeys={extraKeys}
          onExtraKeys={setExtraKeys}
          defaultView={defaultView}
          onDefaultView={onDefaultView}
          fontSize={fontSize}
          onFontSize={changeFontSize}
          appearance={appearance}
          onAppearance={onAppearance}
          graphicsEnabled={graphicsEnabled}
          onGraphics={onGraphics}
          eInkHardware={eInkAvailable}
          booxRefresh={displayRefreshAvailable ? booxRefresh : undefined}
          onRefreshDisplay={
            theme === "eink" && displayRefreshAvailable
              ? refreshDisplay
              : undefined
          }
          session={
            liveSession
              ? {
                  sshReady: inputReady && liveSession.transport === "ssh",
                  local,
                  agent:
                    inputReady && liveSession.transport === "ssh"
                      ? {
                          active: !!agent && agent.phase !== "closed",
                          open: openAgent,
                        }
                      : undefined,
                  install:
                    inputReady &&
                    liveSession.transport === "ssh" &&
                    liveSession.passwordLogin &&
                    /Android/i.test(navigator.userAgent)
                      ? {
                          sessionId: liveSession.id,
                          destination:
                            liveSession.username +
                            "@" +
                            sessionHeaderLabel(liveSession),
                        }
                      : undefined,
                  workspace: liveSession.workspace,
                  stopRecovery: () => stopRecovery(liveSession.id),
                  sessionId: liveSession.id,
                  status: session.status,
                  host: name,
                  mode: presentedViewMode,
                  modeDisabled: !connected || modeDisabled,
                  onMode: setViewMode,
                  onDisconnect: () => {
                    setSettingsOpen(false);
                    disconnect();
                  },
                }
              : null
          }
          onOpenSessions={onOpenSessions}
          onSelectText={selectText}
          onMinimize={onMinimize}
          headerVisible={selectedHeaderVisible}
          orientation={layoutOrientation}
          keyRowVisibility={keyRowVisibility}
          onKeyRowVisibility={(visibility) => {
            clearKeyModifiers();
            setKeyRowVisibility(visibility);
          }}
          onHeaderVisible={setCurrentHeaderVisibility}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      <TerminalInput
        ref={terminalInput}
        disabled={!inputReady || settingsOpen}
        appendOnly={appendOnlyInput}
        armed={keyModifiers}
        onConsumeModifiers={clearKeyModifiers}
        onKey={sendKey}
        onText={sendText}
        onNewline={sendInputNewline}
        onPaste={sendPaste}
      />

      {session.hostKeyPrompt && sessionId !== null && (
        <HostKeyDialog
          prompt={session.hostKeyPrompt}
          onDecision={decideHostKey}
        />
      )}
    </main>
  );
}

function HostKeyDialog({
  prompt,
  onDecision,
}: {
  prompt: HostKeyPrompt;
  onDecision: (accept: boolean) => void;
}) {
  return (
    <div className="fixed inset-0 z-20 flex items-end bg-black/70 p-3 sm:items-center sm:justify-center">
      <section
        className="max-h-full w-full max-w-lg overflow-y-auto rounded-lg border border-zinc-700 bg-zinc-900 p-4 shadow-2xl"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="host-key-title"
      >
        <h2 id="host-key-title" className="text-lg font-semibold">
          {prompt.previousFingerprint ? "Host key changed" : "Unknown host"}
        </h2>
        <p className="mt-2 text-sm text-zinc-300">
          Verify this fingerprint through a trusted channel before connecting to{" "}
          <strong className="break-all">{prompt.host}</strong>:{prompt.port}.
        </p>
        <dl className="mt-3 grid gap-2 rounded bg-zinc-950 p-3 font-mono text-xs break-all">
          <div>
            <dt className="text-zinc-500">Algorithm</dt>
            <dd>{prompt.algorithm}</dd>
          </div>
          <div>
            <dt className="text-zinc-500">Fingerprint</dt>
            <dd>{prompt.fingerprint}</dd>
          </div>
          {prompt.previousFingerprint && (
            <div>
              <dt className="text-red-400">Previously trusted</dt>
              <dd>{prompt.previousFingerprint}</dd>
            </div>
          )}
        </dl>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            className="rounded bg-zinc-700 px-4 py-2"
            onClick={() => onDecision(false)}
          >
            Reject
          </button>
          <button
            type="button"
            className={`rounded px-4 py-2 font-semibold text-white ${
              prompt.previousFingerprint ? "bg-red-700" : "bg-amber-600"
            }`}
            onClick={() => onDecision(true)}
          >
            Trust and connect
          </button>
        </div>
      </section>
    </div>
  );
}

export default App;
