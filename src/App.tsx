import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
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

import { sessionHeaderLabel } from "./sessionHeader";
import {
  initialSessionState,
  reduceSessionEvent,
  type HostKeyPrompt,
  type SessionEvent,
  type SessionUiState,
} from "./sessionState";
import {
  ConversationFeed,
  type ConversationFeedHandle,
} from "./terminal/ConversationFeed";
import { ComposerBar } from "./terminal/ComposerBar";
import { copyTextToClipboard } from "./terminal/clipboard";
import { KeyBar } from "./terminal/KeyBar";
import type { LiveVtFrame } from "./terminal/LiveVtSurface";
import { deriveLiveVtModel } from "./terminal/liveVtModel";
import { RendererMetrics, skippedFrameCount } from "./terminal/renderMetrics";
import { getRendererFlag, RENDERER_FLAGS } from "./terminal/rendererFlags";
import {
  parseAppearance,
  readSystemLightTheme,
  resolveTheme,
  subscribeToSystemTheme,
  type AppearancePreference,
  type TerminalTheme,
} from "./terminal/appearance";
import { useBooxRefresh, useCleanDisplayRefresh } from "./terminal/booxRefresh";
import { newlineInputForShittyUi } from "./terminal/shittyUiInput";
import { TerminalModeToggle } from "./terminal/TerminalModeToggle";
import {
  TerminalSettings,
  type BooxRefreshSettings,
} from "./terminal/TerminalSettings";
import {
  TerminalInput,
  type TerminalInputHandle,
} from "./terminal/TerminalInputView";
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
import type { KeyInput, MouseInput } from "./terminal/terminalInput";
import {
  DEFAULT_VIEW_STORAGE_KEY,
  modeAfterHeaderSwipe,
  parseDefaultView,
  presentedTerminalViewMode,
  presentsShittyUiFeed,
  shouldRevealLiveFeedForInput,
  type TerminalViewMode,
} from "./terminal/terminalViewMode";
import { resolveTerminalViewport } from "./terminal/viewportLayout";
import {
  decodeShittyUiSnapshot,
  isCommandItem,
  liveEditingItem,
  planCommandReuse,
  planCompletionInsertion,
  runningCommandOwnsTerminal,
  type CommandItem,
  type ShittyUiSnapshot,
} from "./terminal/semanticSnapshot";
import { splitModifiedText } from "./terminal/inputModifiers";
import {
  makeCharacterInput,
  makeKeyInput,
  NO_MODIFIERS,
  type KeyModifiers,
} from "./terminal/terminalInput";
import {
  decodeSnapshot,
  demoSnapshot,
  type Snapshot,
} from "./terminal/snapshot";

import { SavedServers, type SavedServer } from "./SavedServers";
import {
  DEFAULT_GRID,
  type GridDimensions,
  type ConnectOptions,
} from "./connection";

type ConnectionRequest =
  ConnectOptions | { profile: SavedServer; secret: string | null };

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

interface LiveSession {
  id: number;
  host: string;
  port: number;
  username: string;
  startedAt: number;
  state: SessionUiState;
  viewMode: TerminalViewMode;
}

interface SessionNavigation {
  screen: "connect" | "sessions" | number;
  sessions: LiveSession[];
  error: string | null;
}

function App() {
  const [navigation, setNavigation] = useState<SessionNavigation>({
    screen: "connect",
    sessions: [],
    error: null,
  });
  const [connecting, setConnecting] = useState(false);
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
      return parseAppearance(
        window.localStorage.getItem(RENDERER_FLAGS.eInk.localStorageKey),
      );
    } catch {
      return "system";
    }
  });
  const systemLight = useSyncExternalStore(
    subscribeToSystemTheme,
    readSystemLightTheme,
  );
  const theme = resolveTheme(appearance, systemLight);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute("data-eink", theme === "eink");
    root.toggleAttribute("data-light", theme === "light");
    return () => {
      root.removeAttribute("data-eink");
      root.removeAttribute("data-light");
    };
  }, [theme]);
  useEffect(() => {
    try {
      window.localStorage.setItem(
        RENDERER_FLAGS.eInk.localStorageKey,
        appearance === "eink" ? "1" : appearance,
      );
    } catch {
      // Keep the preference usable for this app run if storage is denied.
    }
  }, [appearance]);
  const [defaultView, setDefaultView] = useState(() => {
    try {
      return parseDefaultView(
        window.localStorage.getItem(DEFAULT_VIEW_STORAGE_KEY),
      );
    } catch {
      return parseDefaultView(null);
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(DEFAULT_VIEW_STORAGE_KEY, defaultView);
    } catch {
      // Keep the preference usable for this app run if storage is denied.
    }
  }, [defaultView]);
  const checkedStartupVault = useRef(false);
  const takeStartupUnlock = useCallback(() => {
    if (checkedStartupVault.current) return false;
    checkedStartupVault.current = true;
    return true;
  }, []);
  const connectionAttempt = useRef<{ openOnConnect: boolean } | null>(null);
  const { screen, sessions, error } = navigation;
  const current = sessions.find((session) => session.id === screen) ?? null;
  const hasActiveSession =
    isTauri() &&
    sessions.some((session) => session.state.status === "connected");

  const navigate = useCallback((screen: SessionNavigation["screen"]): void => {
    if (connectionAttempt.current)
      connectionAttempt.current.openOnConnect = false;
    setNavigation((state) => ({ ...state, screen, error: null }));
  }, []);
  const openSessions = useCallback(() => navigate("sessions"), [navigate]);
  const minimize = (): void => {
    void invoke("session_minimize").catch((error) =>
      setNavigation((state) => ({ ...state, error: String(error) })),
    );
  };

  const updateSession = (
    id: number,
    update: (session: LiveSession) => LiveSession,
  ): void => {
    setNavigation((state) => ({
      ...state,
      sessions: state.sessions.map((session) =>
        session.id === id ? update(session) : session,
      ),
    }));
  };

  const connect = async (
    request: ConnectionRequest,
    grid: GridDimensions,
  ): Promise<void> => {
    if (connectionAttempt.current) return;
    const attempt = { openOnConnect: true };
    connectionAttempt.current = attempt;
    setConnecting(true);
    setNavigation((state) => ({ ...state, error: null }));
    const startedAt = performance.now();
    let id: number | null = null;
    let initialState: SessionUiState = {
      ...initialSessionState,
      status: "connecting",
    };
    const events = new Channel<SessionEvent>();
    events.onmessage = (event) => {
      const sessionId = id;
      if (sessionId === null) {
        initialState = reduceSessionEvent(initialState, event);
        return;
      }
      if (event.type === "status" && event.status === "disconnected") {
        setNavigation((state) => {
          const ended = state.sessions.find(
            (session) => session.id === sessionId,
          );
          const remaining = state.sessions.filter(
            (session) => session.id !== sessionId,
          );
          return {
            ...state,
            sessions: remaining,
            screen:
              state.screen === sessionId
                ? remaining.length
                  ? "sessions"
                  : "connect"
                : state.screen,
            error:
              state.screen === sessionId || state.screen === "sessions"
                ? (ended?.state.error ?? state.error)
                : state.error,
          };
        });
        return;
      }
      updateSession(sessionId, (session) => ({
        ...session,
        state: reduceSessionEvent(session.state, event),
      }));
    };
    try {
      const destination = "profile" in request ? request.profile : request;
      const sessionId =
        "profile" in request
          ? await invoke<number>("session_connect_profile", {
              profileId: request.profile.id,
              secret: request.secret,
              grid,
              events,
            })
          : await invoke<number>("session_connect", {
              options: { ...request, ...grid },
              events,
            });
      if (initialState.status === "disconnected") {
        setNavigation((state) => ({ ...state, error: initialState.error }));
        return;
      }
      const session: LiveSession = {
        id: sessionId,
        host: destination.host,
        port: destination.port,
        username: destination.username,
        state: initialState,
        startedAt,
        viewMode: defaultView,
      };
      id = sessionId;
      const openOnConnect = attempt.openOnConnect;
      setNavigation((state) => ({
        ...state,
        sessions: [...state.sessions, session],
        screen: openOnConnect ? sessionId : state.screen,
      }));
    } catch (error) {
      setNavigation((state) => ({ ...state, error: String(error) }));
    } finally {
      connectionAttempt.current = null;
      setConnecting(false);
    }
  };

  const disconnect = (sessionId: number): void => {
    void invoke("session_disconnect", { sessionId }).catch((error) =>
      setNavigation((state) => ({ ...state, error: String(error) })),
    );
  };

  useEffect(() => {
    if (screen === "sessions") document.title = "Sessions — shitty";
  }, [screen]);

  if (screen === "sessions") {
    const entries = sessions.map((session) => {
      const address = `${session.username}@${session.host}${session.port === 22 ? "" : `:${session.port}`}`;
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
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Disconnect ${accessibleName}`}
                    className="min-h-11 shrink-0 rounded border border-zinc-700 px-2 text-xs text-zinc-300 active:bg-zinc-800"
                    onClick={() => disconnect(session.id)}
                  >
                    Disconnect
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </main>
    );
  }

  return (
    <TerminalWorkspace
      key={current?.id ?? "connect"}
      liveSession={current}
      error={error}
      connecting={connecting}
      defaultView={defaultView}
      onDefaultView={setDefaultView}
      theme={theme}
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

interface TerminalWorkspaceProps {
  liveSession: LiveSession | null;
  error: string | null;
  connecting: boolean;
  defaultView: TerminalViewMode;
  onDefaultView: (view: TerminalViewMode) => void;
  theme: TerminalTheme;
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
  onViewMode: Dispatch<SetStateAction<TerminalViewMode>>;
  onHostKeyDecision: (prompt: HostKeyPrompt) => void;
}

function TerminalWorkspace({
  liveSession,
  error,
  connecting,
  defaultView,
  onDefaultView,
  theme,
  appearance,
  onAppearance,
  booxRefresh,
  onConnect,
  takeStartupUnlock,
  onOpenSessions,
  onMinimize,
  onDisconnect,
  onViewMode: setViewMode,
  onHostKeyDecision,
}: TerminalWorkspaceProps) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [liveVtFrame, setLiveVtFrame] = useState<LiveVtFrame | null>(null);
  const [uiSnapshot, setUiSnapshot] = useState<ShittyUiSnapshot | null>(null);
  const viewMode = liveSession?.viewMode ?? defaultView;
  const connectedHost = liveSession?.host ?? null;
  const sessionId = liveSession?.id ?? null;
  const startedAt = liveSession?.startedAt;
  const session = liveSession?.state ?? initialSessionState;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [displayRefreshAvailable, setDisplayRefreshAvailable] = useState(false);
  const eInkPreview = useMemo(() => getRendererFlag("eInkPreview"), []);
  const eInkAvailable = displayRefreshAvailable || eInkPreview;
  const refreshingDisplay = useRef(false);
  const [integrationWaitElapsed, setIntegrationWaitElapsed] = useState(false);
  const [layoutOrientation, setLayoutOrientation] = useState(
    currentLayoutOrientation,
  );
  const [headerVisibility, setHeaderVisibility] =
    useState<HeaderVisibilityPreferences>(loadStoredHeaderVisibility);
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
  const activeWorkspace = useRef(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const connectError = actionError ?? session.error ?? error;
  const [toast, setToast] = useState<string | null>(null);
  const seenBell = useRef(session.bellCount);
  const seenClipboardDenial = useRef(session.clipboardDeniedCount);
  const [keyModifiers, setKeyModifiers] = useState<KeyModifiers>(NO_MODIFIERS);
  const [viewport, setViewport] = useState(() =>
    isTauri()
      ? null
      : resolveTerminalViewport(window.visualViewport, window.innerHeight),
  );
  const grid = useRef<GridDimensions>(DEFAULT_GRID);
  const [gridDimensions, setGridDimensions] =
    useState<GridDimensions>(DEFAULT_GRID);
  const pendingResize = useRef<GridDimensions | null>(null);
  const resizeInFlight = useRef(false);
  const terminalInput = useRef<TerminalInputHandle | null>(null);
  const feed = useRef<ConversationFeedHandle | null>(null);
  const uiSnapshotRef = useRef<ShittyUiSnapshot | null>(null);
  const headerSwipe = useRef<{
    pointerId: number;
    x: number;
    y: number;
  } | null>(null);
  const wantedFrame = useRef(0);
  const pulledFrame = useRef(0);
  const framePulling = useRef(false);
  const wantedUiRevision = useRef(0);
  const pulledUiRevision = useRef(0);
  const uiPulling = useRef(false);
  const [rendererMetrics] = useState(() => new RendererMetrics());
  const connected = sessionId !== null;
  const alternateScreen = snapshot?.altScreen === true;
  const selectedHeaderVisible = isHeaderVisible(
    layoutOrientation,
    headerVisibility,
  );
  const showTopBar = shouldShowTopBar(
    connected,
    layoutOrientation,
    headerVisibility,
  );
  const showKeyRow =
    connected &&
    (keyRowVisibility === "always" ||
      (keyRowVisibility === "with-keyboard" && imeVisible));
  const presentedViewMode = presentedTerminalViewMode(
    viewMode,
    alternateScreen,
  );

  const integrationActive = uiSnapshot?.integration === "active";
  useEffect(() => {
    if (startedAt === undefined || integrationActive) return;
    const timer = window.setTimeout(
      () => setIntegrationWaitElapsed(true),
      Math.max(
        0,
        startedAt + SHITTY_UI_INTEGRATION_TIMEOUT_MS - performance.now(),
      ),
    );
    return () => window.clearTimeout(timer);
  }, [integrationActive, startedAt]);
  const integrationTimedOut = !integrationActive && integrationWaitElapsed;

  const feedPresented = presentsShittyUiFeed(
    viewMode,
    alternateScreen,
    session.shittyUiAvailable,
    integrationTimedOut,
  );
  const appendOnlyInput = runningCommandOwnsTerminal(uiSnapshot);
  const composerItem = activeComposerItem(uiSnapshot);
  const composerPhase =
    composerItem === null
      ? "idle"
      : composerItem.phase === "running"
        ? "running"
        : "editing";

  useEffect(() => {
    activeWorkspace.current = true;
    return () => {
      activeWorkspace.current = false;
      pendingResize.current = null;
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
    if (!isTauri()) return;
    let active = true;
    void invoke<boolean>("display_refresh_available")
      .catch(() => false)
      .then((available) => {
        if (active) setDisplayRefreshAvailable(available === true);
      });
    return () => {
      active = false;
    };
  }, [settingsOpen, fastScroll, regional, clean]);

  useEffect(() => {
    const onBack = (event: Event): void => {
      if (event.defaultPrevented) return;
      if (settingsOpen) {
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
  }, [onOpenSessions, settingsOpen]);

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
      window.localStorage.setItem(
        KEY_ROW_VISIBILITY_STORAGE_KEY,
        keyRowVisibility,
      );
    } catch {
      // A denied WebView store must not block the terminal.
    }
  }, [keyRowVisibility]);

  useEffect(() => {
    if (keyRowVisibility !== "with-keyboard") return;
    return subscribeToImeVisibility(() => {
      if (!readImeVisibility()) setKeyModifiers(NO_MODIFIERS);
    });
  }, [keyRowVisibility]);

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

  const decodeTerminalFrame = useCallback(
    (bytes: ArrayBuffer): { snapshot: Snapshot; liveFrame: LiveVtFrame } => {
      const decoded = rendererMetrics.measure("decode", () =>
        decodeSnapshot(bytes),
      );
      const model = rendererMetrics.measure("derive", () =>
        deriveLiveVtModel(decoded),
      );
      const fullModel = rendererMetrics.measure("derive", () =>
        deriveLiveVtModel(decoded, { fullScreen: true }),
      );
      return {
        snapshot: decoded,
        liveFrame: { model, fullModel, readyAt: performance.now() },
      };
    },
    [rendererMetrics],
  );

  useEffect(() => {
    if (sessionId !== null) return;
    let active = true;
    void invoke<ArrayBuffer>("demo_snapshot")
      .then((bytes) => {
        if (active) {
          const decoded = decodeTerminalFrame(bytes);
          setSnapshot(decoded.snapshot);
          setLiveVtFrame(decoded.liveFrame);
        }
      })
      .catch(() => {
        if (active) {
          const decoded = demoSnapshot();
          const model = rendererMetrics.measure("derive", () =>
            deriveLiveVtModel(decoded),
          );
          setSnapshot(decoded);
          setLiveVtFrame({
            model,
            fullModel: rendererMetrics.measure("derive", () =>
              deriveLiveVtModel(decoded, { fullScreen: true }),
            ),
            readyAt: performance.now(),
          });
        }
      });
    return () => {
      active = false;
    };
  }, [decodeTerminalFrame, rendererMetrics, sessionId]);

  useEffect(() => {
    wantedFrame.current = session.frameRevision;
    if (sessionId === null || framePulling.current) return;
    requestAnimationFrame(() => {
      if (!activeWorkspace.current || framePulling.current) return;
      framePulling.current = true;
      const pull = async (): Promise<void> => {
        do {
          const revision = wantedFrame.current;
          try {
            const bytes = await invoke<ArrayBuffer>("session_frame", {
              sessionId,
            });
            if (!activeWorkspace.current) return;
            const skipped = skippedFrameCount(pulledFrame.current, revision);
            if (skipped > 0) rendererMetrics.frameSkipped(skipped);
            const decoded = decodeTerminalFrame(bytes);
            rendererMetrics.frameReceived(decoded.snapshot.sequence);
            setSnapshot(decoded.snapshot);
            setLiveVtFrame(decoded.liveFrame);
            pulledFrame.current = revision;
          } catch (error) {
            if (activeWorkspace.current) {
              setActionError(String(error));
            }
            return;
          }
        } while (
          pulledFrame.current < wantedFrame.current &&
          activeWorkspace.current
        );
      };
      void pull().finally(() => {
        framePulling.current = false;
      });
    });
  }, [decodeTerminalFrame, rendererMetrics, session.frameRevision, sessionId]);

  useEffect(() => {
    wantedUiRevision.current = session.uiRevision;
    if (sessionId === null || uiPulling.current) return;
    requestAnimationFrame(() => {
      if (!activeWorkspace.current || uiPulling.current) return;
      uiPulling.current = true;
      const pull = async (): Promise<void> => {
        do {
          const revision = wantedUiRevision.current;
          try {
            const value = await invoke<unknown>("session_ui_snapshot", {
              sessionId,
            });
            if (!activeWorkspace.current) return;
            const decoded = decodeShittyUiSnapshot(value);
            uiSnapshotRef.current = decoded;
            setUiSnapshot(decoded);
            pulledUiRevision.current = revision;
          } catch (error) {
            if (activeWorkspace.current) {
              setActionError(String(error));
            }
            return;
          }
        } while (
          pulledUiRevision.current < wantedUiRevision.current &&
          activeWorkspace.current
        );
      };
      void pull().finally(() => {
        uiPulling.current = false;
      });
    });
  }, [session.uiRevision, sessionId]);

  useEffect(() => {
    document.title =
      session.title === "" ? "shitty" : `${session.title} — shitty`;
  }, [session.title]);

  useEffect(() => {
    if (sessionId === null) return;
    const reportFocus = (focused: boolean): void => {
      void invoke("session_focus", { sessionId, focused }).catch((error) =>
        setActionError(String(error)),
      );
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
  }, [sessionId]);

  const sendKey = useCallback(
    (input: KeyInput): void => {
      if (sessionId === null) return;
      if (shouldRevealLiveFeedForInput(feedPresented)) {
        feed.current?.revealLive();
      }
      void invoke("session_key", { sessionId, input }).catch((error) =>
        setActionError(String(error)),
      );
    },
    [feedPresented, sessionId],
  );

  const sendInputNewline = useCallback((): void => {
    setKeyModifiers(NO_MODIFIERS);
    sendKey(newlineInputForShittyUi(feedPresented, uiSnapshotRef.current));
  }, [feedPresented, sendKey]);

  const submitCommand = useCallback((): void => {
    terminalInput.current?.reset();
    sendKey(makeKeyInput("enter"));
  }, [sendKey]);

  const stopCommand = useCallback((): void => {
    terminalInput.current?.reset();
    sendKey(makeCharacterInput("c", { control: true }));
  }, [sendKey]);

  const sendPlainText = useCallback(
    (text: string): void => {
      if (sessionId === null || text === "") return;
      if (shouldRevealLiveFeedForInput(feedPresented)) {
        feed.current?.revealLive();
      }
      void invoke("session_text", { sessionId, text }).catch((error) =>
        setActionError(String(error)),
      );
    },
    [feedPresented, sessionId],
  );

  const toggleKeyModifier = useCallback(
    (modifier: "control" | "alt" | "shift"): void => {
      // Arming a modifier only makes sense with the IME open, and Android drops
      // the keyboard when focus drifts: keep the sink focused so the next typed
      // character can pick the modifier up.
      if (!keyModifiers[modifier]) terminalInput.current?.focus();
      setKeyModifiers((current) => ({
        ...current,
        [modifier]: !current[modifier],
      }));
    },
    [keyModifiers],
  );

  const clearKeyModifiers = useCallback((): void => {
    setKeyModifiers(NO_MODIFIERS);
  }, []);

  const sendText = useCallback(
    (text: string): void => {
      if (sessionId === null || text === "") return;
      const armed =
        keyModifiers.control || keyModifiers.alt || keyModifiers.shift;
      if (armed) {
        setKeyModifiers(NO_MODIFIERS);
        const { key, rest } = splitModifiedText(text, keyModifiers);
        if (key !== null) {
          sendKey(makeCharacterInput(key, keyModifiers));
        }
        if (rest !== "") sendPlainText(rest);
        return;
      }
      sendPlainText(text);
    },
    [keyModifiers, sendKey, sendPlainText, sessionId],
  );

  const sendPaste = useCallback(
    (text: string): void => {
      if (sessionId === null || text === "") return;
      if (shouldRevealLiveFeedForInput(feedPresented)) {
        feed.current?.revealLive();
      }
      void invoke("session_paste", { sessionId, text }).catch((error) =>
        setActionError(String(error)),
      );
    },
    [feedPresented, sessionId],
  );

  const copy = useCallback((text: string): void => {
    void copyTextToClipboard(text).catch((error) =>
      setActionError(String(error)),
    );
  }, []);

  // Reuse pastes a historical command into the live zsh buffer without
  // executing it. An existing draft is replaced in place; zsh keeps the killed
  // draft in its kill ring, so Ctrl-Y can restore it. Enter is never sent.
  const reuseCommand = useCallback(
    (command: string): void => {
      if (sessionId === null || command === "") return;
      const plan = planCommandReuse(
        liveEditingItem(uiSnapshotRef.current),
        command,
      );
      if (!plan) return;
      feed.current?.revealLive();
      terminalInput.current?.focus();
      void invoke("session_reuse_command", {
        sessionId,
        text: plan.command,
        clearDraft: plan.clearDraft,
      }).catch((error) => setActionError(String(error)));
    },
    [sessionId],
  );

  const insertCompletion = useCallback(
    (candidate: string): void => {
      const plan = planCompletionInsertion(
        liveEditingItem(uiSnapshotRef.current),
        candidate,
      );
      if (sessionId === null || plan === null) return;
      feed.current?.revealLive();
      const paste = (): Promise<void> =>
        invoke("session_paste", { sessionId, text: plan.text });
      const insert = plan.clearWord
        ? invoke("session_key", {
            sessionId,
            input: makeCharacterInput("w", { control: true }),
          }).then(paste)
        : paste();
      void insert.catch((error) => setActionError(String(error)));
    },
    [sessionId],
  );

  const sendMouse = useCallback(
    (input: MouseInput): void => {
      terminalInput.current?.reset();
      if (sessionId === null) return;
      if (
        input.action === "press" &&
        (input.button === "four" || input.button === "five")
      ) {
        reportScroll?.();
      }
      void invoke("session_mouse", { sessionId, input }).catch((error) =>
        setActionError(String(error)),
      );
    },
    [reportScroll, sessionId],
  );

  const scrollTerminal = useCallback(
    (deltaRows: number): void => {
      if (sessionId === null || deltaRows === 0) return;
      reportScroll?.();
      void invoke("session_scroll", {
        sessionId,
        deltaRows,
      }).catch((error) => setActionError(String(error)));
    },
    [reportScroll, sessionId],
  );

  const scrollTerminalToBottom = useCallback((): void => {
    if (sessionId === null) return;
    void invoke("session_scroll_bottom", { sessionId }).catch((error) =>
      setActionError(String(error)),
    );
  }, [sessionId]);

  const drainResize = useCallback(async (): Promise<void> => {
    if (resizeInFlight.current) return;
    resizeInFlight.current = true;
    try {
      while (pendingResize.current !== null) {
        const dimensions = pendingResize.current;
        pendingResize.current = null;
        if (sessionId === null) continue;
        try {
          await invoke("session_resize", {
            sessionId,
            ...dimensions,
          });
        } catch (error) {
          setActionError(String(error));
        }
      }
    } finally {
      resizeInFlight.current = false;
    }
  }, [sessionId]);

  const onGridSize = useCallback(
    (dimensions: GridDimensions): void => {
      grid.current = dimensions;
      setGridDimensions((current) =>
        current.rows === dimensions.rows &&
        current.cols === dimensions.cols &&
        current.cellWidth === dimensions.cellWidth &&
        current.cellHeight === dimensions.cellHeight
          ? current
          : dimensions,
      );
      if (sessionId === null) return;
      pendingResize.current = dimensions;
      void drainResize();
    },
    [drainResize, sessionId],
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
    if (!connected || alternateScreen || event.pointerType !== "touch") return;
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
        <header className="flex shrink-0 items-center gap-2 border-b border-zinc-800 px-2 py-0.5">
          {onMinimize && <SessionMinimizeButton onMinimize={onMinimize} />}
          <div
            className="flex min-w-0 flex-1 touch-pan-y items-baseline gap-2 select-none"
            title="Swipe horizontally to switch terminal presentation"
            onPointerDown={beginHeaderSwipe}
            onPointerUp={finishHeaderSwipe}
            onPointerCancel={() => {
              headerSwipe.current = null;
            }}
          >
            <h1 className="shrink-0 text-sm leading-none font-semibold tracking-tight">
              shitty
            </h1>
            <p className="truncate text-xs leading-none text-zinc-500">
              {sessionHeaderLabel(connected ? connectedHost : null)}
            </p>
          </div>
          {connected && (
            <TerminalModeToggle
              mode={presentedViewMode}
              disabled={alternateScreen}
              onMode={setViewMode}
            />
          )}
          {onOpenSessions && (
            <button
              type="button"
              className="min-h-8 touch-manipulation rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 active:bg-zinc-800"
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
          inactive={connected && feedPresented}
          theme={theme}
          onGridSize={onGridSize}
          onFocusInput={() => terminalInput.current?.focus()}
          onMouse={sendMouse}
          onScroll={scrollTerminal}
          onRefreshRegion={feedPresented ? undefined : reportRegion}
        />
        {connected && (
          <div
            className={
              feedPresented ? "absolute inset-0" : "invisible absolute inset-0"
            }
            aria-hidden={!feedPresented}
            onScrollCapture={feedPresented ? reportScroll : undefined}
          >
            <ConversationFeed
              ref={feed}
              snapshot={uiSnapshot}
              theme={theme}
              liveVtFrame={liveVtFrame}
              cellWidth={gridDimensions.cellWidth}
              cellHeight={gridDimensions.cellHeight}
              rendererMetrics={rendererMetrics}
              onFocusInput={() => terminalInput.current?.focus()}
              onReuseCommand={reuseCommand}
              onInsertCompletion={insertCompletion}
              onCopy={copy}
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

      {connected && feedPresented && (
        <ComposerBar
          phase={composerPhase}
          command={composerItem?.command ?? ""}
          cursorOffset={composerItem?.cursorOffset ?? 0}
          onFocus={() => terminalInput.current?.focus()}
          onRun={submitCommand}
          onStop={stopCommand}
          onRefreshRegion={reportRegion}
        />
      )}

      {showKeyRow && (
        <KeyBar
          modifiers={keyModifiers}
          onToggleModifier={toggleKeyModifier}
          onClearModifiers={clearKeyModifiers}
          onKey={(input) => {
            terminalInput.current?.reset();
            const plainEnter =
              input.code.kind === "enter" &&
              !input.modifiers.control &&
              !input.modifiers.alt &&
              !input.modifiers.meta;
            if (feedPresented && plainEnter) {
              sendInputNewline();
            } else {
              sendKey(input);
            }
          }}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}
      {!connected && (
        <SavedServers
          takeStartupUnlock={takeStartupUnlock}
          disabled={settingsOpen || connecting}
          onConnect={(options) => onConnect(options, grid.current)}
          onConnectProfile={(profile, secret) =>
            onConnect({ profile, secret }, grid.current)
          }
        />
      )}

      {settingsOpen && (
        <TerminalSettings
          defaultView={defaultView}
          onDefaultView={onDefaultView}
          appearance={appearance}
          onAppearance={onAppearance}
          eInkHardware={eInkAvailable}
          booxRefresh={displayRefreshAvailable ? booxRefresh : undefined}
          onRefreshDisplay={
            theme === "eink" && displayRefreshAvailable
              ? refreshDisplay
              : undefined
          }
          session={
            connected
              ? {
                  host: connectedHost ?? "unknown host",
                  mode: presentedViewMode,
                  modeDisabled: alternateScreen,
                  onMode: setViewMode,
                  onDisconnect: () => {
                    setSettingsOpen(false);
                    disconnect();
                  },
                }
              : null
          }
          onOpenSessions={onOpenSessions}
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
        disabled={!connected || settingsOpen}
        appendOnly={appendOnlyInput}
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
        className="w-full max-w-lg rounded-lg border border-zinc-700 bg-zinc-900 p-4 shadow-2xl"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="host-key-title"
      >
        <h2 id="host-key-title" className="text-lg font-semibold">
          {prompt.previousFingerprint ? "Host key changed" : "Unknown host"}
        </h2>
        <p className="mt-2 text-sm text-zinc-300">
          Verify this fingerprint through a trusted channel before connecting to{" "}
          <strong>{prompt.host}</strong>:{prompt.port}.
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
