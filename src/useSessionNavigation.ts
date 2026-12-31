import { SHITTY_UI_PREVIEW } from "./terminal/rendererFlags";
import { FeedMemory } from "@shittyui/core";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import {
  useCallback,
  useRef,
  useState,
  useEffect,
  useEffectEvent,
  useSyncExternalStore,
} from "react";
import type { ConnectOptions, GridDimensions } from "./connection";
import type { SavedServer } from "./SavedServers";
import {
  initialSessionState,
  reduceSessionEvent,
  type SessionEvent,
  type SessionUiState,
} from "./sessionState";
import type { TerminalViewMode } from "./terminal/terminalViewMode";
import type { TerminalTheme } from "./terminal/appearance";
import type { TerminalDisplay, TerminalHost } from "./terminal/terminalHost";
import { setTerminalGraphics, tauriTerminal } from "./tauriTerminal";

export type Transport = "ssh" | "mosh";
export type LocalKind = "desktop" | "termux";

export type ConnectionRequest =
  | { transport: LocalKind }
  | ((ConnectOptions | { profile: SavedServer; secret: string | null }) & {
      workspace?: string;
      transport?: Transport;
    });

type Destination =
  | { transport: LocalKind }
  | {
      transport: Transport;
      host: string;
      port: number;
      username: string;
      passwordLogin: boolean;
    };

export type LiveSession = Destination & {
  terminal: TerminalHost;
  workspace: string | null;
  id: number;
  connectedAt: number | null;
  memory: FeedMemory | undefined;
  unread: boolean;
  state: SessionUiState;
  viewMode: TerminalViewMode;
};

interface SessionNavigation {
  screen: "connect" | "sessions" | number;
  sessions: LiveSession[];
  error: string | null;
}

function subscribeVisibility(notify: () => void) {
  document.addEventListener("visibilitychange", notify);
  return () => document.removeEventListener("visibilitychange", notify);
}

export function useSessionNavigation(
  defaultView: TerminalViewMode,
  onEnded: (id: number) => void,
  theme: TerminalTheme,
  agentView: number | null,
  graphicsEnabled: boolean,
) {
  const [navigation, setNavigation] = useState<SessionNavigation>({
    screen: "connect",
    sessions: [],
    error: null,
  });
  const [retry, setRetry] = useState<{
    profile: SavedServer;
    workspace: string;
    grid: GridDimensions;
    tries: number;
  } | null>(null);
  const locks = useRef(0);
  useEffect(() => {
    const lock = () => {
      locks.current++;
      setRetry(null);
    };
    window.addEventListener("shitty:vault-locked", lock);
    return () => window.removeEventListener("shitty:vault-locked", lock);
  }, []);
  const detached = useRef(new Set<number>());
  // Separate from detached, so a failed termination cannot undo a detach.
  const terminating = useRef(new Set<number>());
  const [connecting, setConnecting] = useState(false);
  const [localKind, setLocalKind] = useState<LocalKind | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    void invoke<string | null>("session_local_kind")
      .then((kind) => {
        if (active && (kind === "desktop" || kind === "termux"))
          setLocalKind(kind);
      })
      .catch(() => {
        // Older hosts still support ordinary SSH.
      });
    return () => {
      active = false;
    };
  }, []);
  const connectionAttempt = useRef<{ openOnConnect: boolean } | null>(null);
  const { screen, sessions, error } = navigation;
  // Settings apply to every live SSH session, including background tabs.
  // Tauri commands are concurrent, so serialize rapid preference changes.
  const imageModes = useRef(
    new Map<number, { enabled: boolean; update: Promise<void> }>(),
  );
  useEffect(() => {
    for (const { id } of sessions) {
      const mode = imageModes.current.get(id);
      if (!mode || mode.enabled === graphicsEnabled) continue;
      mode.enabled = graphicsEnabled;
      mode.update = mode.update
        .then(() => {
          if (imageModes.current.has(id))
            return setTerminalGraphics(id, graphicsEnabled);
        })
        .catch(() => {
          if (imageModes.current.has(id)) {
            setNavigation((state) => ({
              ...state,
              error: "Could not update SSH terminal images.",
            }));
          }
        });
    }
  }, [graphicsEnabled, sessions]);
  const active = useRef(screen);
  useEffect(() => {
    active.current = screen;
  }, [screen]);
  const current = sessions.find((session) => session.id === screen) ?? null;
  // Keep the command queue for the lifetime of the session, even while the
  // workspace is unmounted. A background shell can still query its display.
  const displays = useRef(new WeakMap<TerminalHost, TerminalDisplay>());
  const hidden = useSyncExternalStore(
    subscribeVisibility,
    () => document.hidden,
  );
  const visibleId =
    hidden || retry || agentView === screen ? null : current?.id;
  useEffect(() => {
    for (const { id, terminal } of sessions) {
      const visible = id === visibleId;
      const previous = displays.current.get(terminal);
      if (previous?.theme === theme && previous.visible === visible) continue;
      const display = { theme, visible };
      displays.current.set(terminal, display);
      void terminal.controls?.display(display).catch((error) => {
        setNavigation((state) =>
          state.screen === id ? { ...state, error: String(error) } : state,
        );
      });
    }
  }, [sessions, theme, visibleId]);
  const hasActiveSession =
    isTauri() &&
    sessions.some((session) => session.state.status === "connected");

  const navigate = useCallback((screen: SessionNavigation["screen"]): void => {
    setRetry(null);
    if (connectionAttempt.current)
      connectionAttempt.current.openOnConnect = false;
    setNavigation((state) => ({
      ...state,
      screen,
      error: null,
      sessions: state.sessions.map((s) =>
        s.id === screen ? { ...s, unread: false } : s,
      ),
    }));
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
    tries = 0,
  ): Promise<void> => {
    if (!isTauri() || connectionAttempt.current) return;
    setRetry(null);
    const graphics =
      graphicsEnabled && (request.transport ?? "ssh") === "ssh";
    const workspace =
      "workspace" in request && request.transport !== "mosh"
        ? request.workspace || null
        : null;
    const profile =
      "profile" in request && request.secret === null ? request.profile : null;
    const attempt = { openOnConnect: true };
    connectionAttempt.current = attempt;
    setConnecting(true);
    setNavigation((state) => ({ ...state, error: null }));
    let connectedAt: number | null = null;
    let id: number | null = null;
    const generation = locks.current;
    let exited = false;
    let retryingTransport = tries > 0;
    const scheduleRecovery = () => {
      if (
        workspace &&
        profile &&
        (connectedAt !== null || retryingTransport) &&
        !exited &&
        tries < 3 &&
        generation === locks.current
      )
        setRetry({ profile, workspace, grid, tries: tries + 1 });
    };
    let initialState: SessionUiState = {
      ...initialSessionState,
      status: "connecting",
    };
    try {
      const events = new Channel<SessionEvent>();
      events.onmessage = (event) => {
        if (event.type === "exitStatus") exited = true;
        if (
          event.type === "hostKeyPrompt" ||
          (event.type === "status" && event.status === "authenticating")
        )
          retryingTransport = false;
        if (event.type === "status" && event.status === "connected")
          connectedAt ??= performance.now();
        const sessionId = id;
        if (sessionId === null) {
          initialState = reduceSessionEvent(initialState, event);
          return;
        }
        if (event.type === "status" && event.status === "disconnected") {
          imageModes.current.delete(sessionId);
          onEnded(sessionId);
          const ending = terminating.current.delete(sessionId);
          const intentional = detached.current.delete(sessionId) || ending;
          if (!intentional && active.current === sessionId) scheduleRecovery();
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
        setNavigation((state) => ({
          ...state,
          sessions: state.sessions.map((session) =>
            session.id !== sessionId
              ? session
              : {
                  ...session,
                  connectedAt,
                  unread:
                    session.unread ||
                    (state.screen !== sessionId &&
                      (event.type === "frameReady" ||
                        event.type === "uiRevision")),
                  state: reduceSessionEvent(session.state, event),
                },
          ),
        }));
      };
      const display = { theme, visible: !document.hidden };
      let destination: Destination;
      let sessionId: number;
      if (!("host" in request) && !("profile" in request)) {
        destination = { transport: request.transport };
        sessionId = await invoke<number>("session_local_start", {
          grid,
          display,
          events,
        });
      } else {
        const transport = request.transport ?? "ssh";
        const remote = "profile" in request ? request.profile : request;
        destination = {
          transport,
          host: remote.host,
          port: remote.port,
          username: remote.username,
          passwordLogin: remote.authentication.type === "password",
        };
        sessionId =
          "profile" in request
            ? await invoke<number>("session_connect_profile", {
                workspace,
                transport,
                profileId: request.profile.id,
                secret: request.secret,
                grid: { ...grid, graphics },
                display,
                events,
              })
            : await invoke<number>("session_connect", {
                workspace,
                transport,
                options: { ...request, ...grid, graphics },
                display,
                events,
              });
      }
      if (initialState.status === "disconnected") {
        if (attempt.openOnConnect) scheduleRecovery();
        setNavigation((state) => ({ ...state, error: initialState.error }));
        return;
      }
      const terminal = tauriTerminal(
        sessionId,
        destination.transport === "ssh",
      );
      displays.current.set(terminal, display);
      const session: LiveSession = {
        terminal,
        id: sessionId,
        workspace,
        ...destination,
        state: initialState,
        memory:
          SHITTY_UI_PREVIEW && destination.transport === "ssh"
            ? new FeedMemory()
            : undefined,
        unread: false,
        connectedAt,
        viewMode: destination.transport === "ssh" ? defaultView : "terminal",
      };
      id = sessionId;
      if (destination.transport === "ssh")
        imageModes.current.set(sessionId, {
          enabled: graphics,
          update: Promise.resolve(),
        });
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

  const resume = useEffectEvent(() => {
    if (retry)
      void connect(
        { profile: retry.profile, workspace: retry.workspace, secret: null },
        retry.grid,
        retry.tries,
      );
  });
  useEffect(() => {
    if (!retry) return;
    const timer = window.setTimeout(() => resume(), 1000 * 2 ** retry.tries);
    return () => clearTimeout(timer);
  }, [retry]);
  const disconnect = (sessionId: number): void => {
    detached.current.add(sessionId);
    void invoke("session_disconnect", { sessionId }).catch((error) =>
      setNavigation((state) => ({ ...state, error: String(error) })),
    );
  };

  return {
    screen,
    sessions,
    error,
    current,
    retry,
    cancelRetry: () => setRetry(null),
    connecting,
    localKind,
    hasActiveSession,
    openSessions,
    navigate,
    updateSession,
    connect,
    disconnect,
    /** Returns an undo for when the workspace turns out to still be running. */
    stopRecovery: (sessionId: number) => {
      terminating.current.add(sessionId);
      return () => {
        terminating.current.delete(sessionId);
      };
    },
    minimize,
  };
}
