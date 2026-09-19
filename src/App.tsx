import { Channel, invoke } from "@tauri-apps/api/core";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import {
  resolveTestConnectionDefaults,
  type TestConnectionDefaults,
} from "./testConnectionDefaults";
import { sessionHeaderLabel } from "./sessionHeader";
import {
  initialSessionState,
  reduceSessionEvent,
  type HostKeyPrompt,
  type SessionEvent,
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
import { newlineInputForShittyUi } from "./terminal/shittyUiInput";
import { TerminalModeToggle } from "./terminal/TerminalModeToggle";
import { TerminalSettings } from "./terminal/TerminalSettings";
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
import type { KeyInput, MouseInput } from "./terminal/terminalInput";
import {
  modeAfterHeaderSwipe,
  presentedTerminalViewMode,
  presentsShittyUiFeed,
  shouldRevealLiveFeedForInput,
  type TerminalViewMode,
} from "./terminal/terminalViewMode";
import { resolveTerminalViewport } from "./terminal/viewportLayout";
import {
  resolveTerminalPanel,
  type TerminalPanelState,
} from "./terminal/viewportLayout";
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
import shittyLogo from "../src-tauri/icons/128x128@2x.png";

interface GridDimensions {
  rows: number;
  cols: number;
  cellWidth: number;
  cellHeight: number;
}

type Authentication =
  | { type: "password"; password: string }
  | { type: "privateKey"; privateKey: string; passphrase: string | null };

interface ConnectOptions extends GridDimensions {
  host: string;
  port: number;
  username: string;
  authentication: Authentication;
}

const DEFAULT_GRID: GridDimensions = {
  rows: 24,
  cols: 80,
  cellWidth: 9,
  cellHeight: 20,
};

const TEST_CONNECTION_DEFAULTS = resolveTestConnectionDefaults(import.meta.env);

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
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [liveVtFrame, setLiveVtFrame] = useState<LiveVtFrame | null>(null);
  const [uiSnapshot, setUiSnapshot] = useState<ShittyUiSnapshot | null>(null);
  const [viewMode, setViewMode] = useState<TerminalViewMode>("blocks");
  const [connectedHost, setConnectedHost] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [timedOutSession, setTimedOutSession] = useState<number | null>(null);
  const [layoutOrientation, setLayoutOrientation] = useState(
    currentLayoutOrientation,
  );
  const [headerVisibility, setHeaderVisibility] =
    useState<HeaderVisibilityPreferences>(loadStoredHeaderVisibility);
  const sessionIdRef = useRef<number | null>(null);
  const [session, dispatch] = useReducer(
    reduceSessionEvent,
    initialSessionState,
  );
  const [connectError, setConnectError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [keyModifiers, setKeyModifiers] = useState<KeyModifiers>(NO_MODIFIERS);
  const [viewport, setViewport] = useState(() =>
    resolveTerminalViewport(window.visualViewport, window.innerHeight),
  );
  const terminalPanelRef = useRef<HTMLDivElement | null>(null);
  const terminalPanelState = useRef<TerminalPanelState | null>(null);
  const [terminalPanelHeight, setTerminalPanelHeight] = useState<number | null>(
    null,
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
  const presentedViewMode = presentedTerminalViewMode(
    viewMode,
    alternateScreen,
  );

  const integrationActive = uiSnapshot?.integration === "active";
  useEffect(() => {
    if (!connected || integrationActive || sessionId === null) return;
    const timer = window.setTimeout(
      () => setTimedOutSession(sessionId),
      SHITTY_UI_INTEGRATION_TIMEOUT_MS,
    );
    return () => window.clearTimeout(timer);
  }, [connected, integrationActive, sessionId]);
  const integrationTimedOut =
    !integrationActive && sessionId !== null && timedOutSession === sessionId;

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
    document.getElementById("splash")?.remove();
  }, []);

  useEffect(() => {
    let animationFrame = 0;
    const update = (): void => {
      cancelAnimationFrame(animationFrame);
      animationFrame = requestAnimationFrame(() => {
        const next = resolveTerminalViewport(
          window.visualViewport,
          window.innerHeight,
        );
        setViewport((current) =>
          current.height === next.height && current.top === next.top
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

  // The remote terminal keeps its keyboard-closed size: a PTY resize on every
  // IME toggle makes full-screen applications repaint and move the reader.
  // Only the canvas panel is frozen; the conversation feed still shrinks so
  // its own scrolling, follow and jump affordances stay visible above Gboard.
  useLayoutEffect(() => {
    const node = terminalPanelRef.current;
    if (!node) return;
    const publish = (): void => {
      const visual = window.visualViewport;
      const next = resolveTerminalPanel(terminalPanelState.current, {
        width: window.innerWidth,
        height: Math.round(visual?.height ?? window.innerHeight),
        panelHeight: node.clientHeight,
        keyboardCapable: /Android/i.test(navigator.userAgent),
      });
      terminalPanelState.current = next;
      setTerminalPanelHeight(next.panelHeight);
    };
    const observer = new ResizeObserver(publish);
    observer.observe(node);
    publish();
    return () => observer.disconnect();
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
      if (sessionIdRef.current !== sessionId || framePulling.current) return;
      framePulling.current = true;
      const pull = async (): Promise<void> => {
        do {
          const revision = wantedFrame.current;
          try {
            const bytes = await invoke<ArrayBuffer>("session_frame", {
              sessionId,
            });
            if (sessionIdRef.current !== sessionId) return;
            const skipped = skippedFrameCount(pulledFrame.current, revision);
            if (skipped > 0) rendererMetrics.frameSkipped(skipped);
            const decoded = decodeTerminalFrame(bytes);
            rendererMetrics.frameReceived(decoded.snapshot.sequence);
            setSnapshot(decoded.snapshot);
            setLiveVtFrame(decoded.liveFrame);
            pulledFrame.current = revision;
          } catch (error) {
            if (sessionIdRef.current === sessionId) {
              setConnectError(String(error));
            }
            return;
          }
        } while (
          pulledFrame.current < wantedFrame.current &&
          sessionIdRef.current === sessionId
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
      if (sessionIdRef.current !== sessionId || uiPulling.current) return;
      uiPulling.current = true;
      const pull = async (): Promise<void> => {
        do {
          const revision = wantedUiRevision.current;
          try {
            const value = await invoke<unknown>("session_ui_snapshot", {
              sessionId,
            });
            if (sessionIdRef.current !== sessionId) return;
            const decoded = decodeShittyUiSnapshot(value);
            uiSnapshotRef.current = decoded;
            setUiSnapshot(decoded);
            pulledUiRevision.current = revision;
          } catch (error) {
            if (sessionIdRef.current === sessionId) {
              setConnectError(String(error));
            }
            return;
          }
        } while (
          pulledUiRevision.current < wantedUiRevision.current &&
          sessionIdRef.current === sessionId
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
        setConnectError(String(error)),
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
    };
  }, [sessionId]);

  const sendKey = useCallback(
    (input: KeyInput): void => {
      const activeSession = sessionIdRef.current;
      if (activeSession === null) return;
      if (shouldRevealLiveFeedForInput(feedPresented)) {
        feed.current?.revealLive();
      }
      void invoke("session_key", { sessionId: activeSession, input }).catch(
        (error) => setConnectError(String(error)),
      );
    },
    [feedPresented],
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
      const activeSession = sessionIdRef.current;
      if (activeSession === null || text === "") return;
      if (shouldRevealLiveFeedForInput(feedPresented)) {
        feed.current?.revealLive();
      }
      void invoke("session_text", { sessionId: activeSession, text }).catch(
        (error) => setConnectError(String(error)),
      );
    },
    [feedPresented],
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
      const activeSession = sessionIdRef.current;
      if (activeSession === null || text === "") return;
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
    [keyModifiers, sendKey, sendPlainText],
  );

  const sendPaste = useCallback(
    (text: string): void => {
      const activeSession = sessionIdRef.current;
      if (activeSession === null || text === "") return;
      if (shouldRevealLiveFeedForInput(feedPresented)) {
        feed.current?.revealLive();
      }
      void invoke("session_paste", { sessionId: activeSession, text }).catch(
        (error) => setConnectError(String(error)),
      );
    },
    [feedPresented],
  );

  const copy = useCallback((text: string): void => {
    void copyTextToClipboard(text).catch((error) =>
      setConnectError(String(error)),
    );
  }, []);

  // Reuse pastes a historical command into the live zsh buffer without
  // executing it. An existing draft is replaced in place; zsh keeps the killed
  // draft in its kill ring, so Ctrl-Y can restore it. Enter is never sent.
  const reuseCommand = useCallback((command: string): void => {
    const activeSession = sessionIdRef.current;
    if (activeSession === null || command === "") return;
    const plan = planCommandReuse(
      liveEditingItem(uiSnapshotRef.current),
      command,
    );
    if (!plan) return;
    feed.current?.revealLive();
    terminalInput.current?.focus();
    const paste = (): Promise<void> =>
      invoke("session_paste", { sessionId: activeSession, text: plan.command });
    const send = plan.clearDraft
      ? invoke("session_key", {
          sessionId: activeSession,
          input: makeCharacterInput("u", { control: true }),
        }).then(paste)
      : paste();
    void send.catch((error) => setConnectError(String(error)));
  }, []);

  const insertCompletion = useCallback((candidate: string): void => {
    const activeSession = sessionIdRef.current;
    const plan = planCompletionInsertion(
      liveEditingItem(uiSnapshotRef.current),
      candidate,
    );
    if (activeSession === null || plan === null) return;
    feed.current?.revealLive();
    const paste = (): Promise<void> =>
      invoke("session_paste", { sessionId: activeSession, text: plan.text });
    const insert = plan.clearWord
      ? invoke("session_key", {
          sessionId: activeSession,
          input: makeCharacterInput("w", { control: true }),
        }).then(paste)
      : paste();
    void insert.catch((error) => setConnectError(String(error)));
  }, []);

  const sendMouse = useCallback((input: MouseInput): void => {
    terminalInput.current?.reset();
    const activeSession = sessionIdRef.current;
    if (activeSession === null) return;
    void invoke("session_mouse", { sessionId: activeSession, input }).catch(
      (error) => setConnectError(String(error)),
    );
  }, []);

  const scrollTerminal = useCallback((deltaRows: number): void => {
    const activeSession = sessionIdRef.current;
    if (activeSession === null || deltaRows === 0) return;
    void invoke("session_scroll", {
      sessionId: activeSession,
      deltaRows,
    }).catch((error) => setConnectError(String(error)));
  }, []);

  const drainResize = useCallback(async (): Promise<void> => {
    if (resizeInFlight.current) return;
    resizeInFlight.current = true;
    try {
      while (pendingResize.current !== null) {
        const dimensions = pendingResize.current;
        pendingResize.current = null;
        const activeSession = sessionIdRef.current;
        if (activeSession === null) continue;
        try {
          await invoke("session_resize", {
            sessionId: activeSession,
            ...dimensions,
          });
        } catch (error) {
          setConnectError(String(error));
        }
      }
    } finally {
      resizeInFlight.current = false;
    }
  }, []);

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
      if (sessionIdRef.current === null) return;
      pendingResize.current = dimensions;
      void drainResize();
    },
    [drainResize],
  );

  const connect = async (options: ConnectOptions): Promise<void> => {
    rendererMetrics.reset();
    setKeyModifiers(NO_MODIFIERS);
    wantedFrame.current = 0;
    pulledFrame.current = 0;
    wantedUiRevision.current = 0;
    pulledUiRevision.current = 0;
    setConnectError(null);
    setConnectedHost(null);
    setUiSnapshot(null);
    uiSnapshotRef.current = null;
    dispatch({ type: "reset" });
    let endedBeforeCommandReturned = false;
    const events = new Channel<SessionEvent>();
    events.onmessage = (event) => {
      dispatch(event);
      if (event.type === "error") setConnectError(event.message);
      if (event.type === "clipboardDenied") {
        setToast("Remote clipboard write blocked by policy.");
      }
      if (event.type === "bell") navigator.vibrate?.(30);
      if (event.type === "status" && event.status === "disconnected") {
        endedBeforeCommandReturned = true;
        sessionIdRef.current = null;
        setSessionId(null);
        setConnectedHost(null);
        setSettingsOpen(false);
        setUiSnapshot(null);
        uiSnapshotRef.current = null;
      }
    };
    try {
      const id = await invoke<number>("session_connect", {
        options: { ...options, ...grid.current },
        events,
      });
      if (endedBeforeCommandReturned) return;
      sessionIdRef.current = id;
      setSessionId(id);
      setConnectedHost(options.host);
      setSnapshot(null);
      setLiveVtFrame(null);
      terminalInput.current?.focus();
    } catch (error) {
      setConnectError(String(error));
    }
  };

  const disconnect = (): void => {
    if (sessionId === null) return;
    setKeyModifiers(NO_MODIFIERS);
    setUiSnapshot(null);
    uiSnapshotRef.current = null;
    void invoke("session_disconnect", { sessionId }).catch((error) =>
      setConnectError(String(error)),
    );
  };

  const decideHostKey = (accept: boolean): void => {
    if (sessionId === null) return;
    void invoke("session_host_key_decision", { sessionId, accept })
      .then(() => {
        dispatch({ type: "status", status: "connecting" });
      })
      .catch((error) => setConnectError(String(error)));
  };

  const setCurrentHeaderVisibility = (visible: boolean): void => {
    setHeaderVisibility((current) =>
      updateHeaderVisibility(current, layoutOrientation, visible),
    );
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

  return (
    <main
      className="fixed inset-x-0 flex min-h-0 flex-col overflow-hidden bg-zinc-950 text-zinc-100"
      style={{ height: `${viewport.height}px`, top: `${viewport.top}px` }}
    >
      {showTopBar && (
        <header className="flex items-center gap-2 border-b border-zinc-800 px-2 py-0.5">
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
            <>
              <TerminalModeToggle
                mode={presentedViewMode}
                disabled={alternateScreen}
                onMode={setViewMode}
              />
              <button
                type="button"
                className="min-h-8 touch-manipulation rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300 active:bg-zinc-800"
                onClick={disconnect}
              >
                Disconnect
              </button>
            </>
          )}
        </header>
      )}

      <div
        ref={terminalPanelRef}
        className="relative min-h-0 flex-1 overflow-hidden"
      >
        <div
          className={
            terminalPanelHeight === null
              ? "absolute inset-0 flex flex-col"
              : "absolute inset-x-0 bottom-0 flex flex-col"
          }
          style={
            terminalPanelHeight === null
              ? undefined
              : { height: `${terminalPanelHeight}px` }
          }
        >
          <TerminalView
            snapshot={snapshot}
            inactive={connected && feedPresented}
            onGridSize={onGridSize}
            onFocusInput={() => terminalInput.current?.focus()}
            onMouse={sendMouse}
            onScroll={scrollTerminal}
          />
        </div>
        {connected && (
          <div
            className={
              feedPresented ? "absolute inset-0" : "invisible absolute inset-0"
            }
            aria-hidden={!feedPresented}
          >
            <ConversationFeed
              ref={feed}
              snapshot={uiSnapshot}
              liveVtFrame={liveVtFrame}
              cellWidth={gridDimensions.cellWidth}
              cellHeight={gridDimensions.cellHeight}
              rendererMetrics={rendererMetrics}
              onFocusInput={() => terminalInput.current?.focus()}
              onReuseCommand={reuseCommand}
              onInsertCompletion={insertCompletion}
              onCopy={copy}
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
        />
      )}

      {connected ? (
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
      ) : (
        <ConnectionForm disabled={false} onConnect={connect} />
      )}

      {connected && settingsOpen && (
        <TerminalSettings
          host={connectedHost ?? "unknown host"}
          mode={presentedViewMode}
          modeDisabled={alternateScreen}
          headerVisible={selectedHeaderVisible}
          orientation={layoutOrientation}
          onMode={setViewMode}
          onHeaderVisible={setCurrentHeaderVisibility}
          onDisconnect={() => {
            setSettingsOpen(false);
            disconnect();
          }}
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

export function ConnectionForm({
  disabled,
  onConnect,
  defaults = TEST_CONNECTION_DEFAULTS,
}: {
  disabled: boolean;
  onConnect: (options: ConnectOptions) => Promise<void>;
  defaults?: TestConnectionDefaults;
}) {
  const [host, setHost] = useState(defaults.host);
  const [port, setPort] = useState(defaults.port);
  const [username, setUsername] = useState(defaults.username);
  const [password, setPassword] = useState("");
  const [privateKey, setPrivateKey] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [method, setMethod] = useState<"password" | "privateKey">("password");
  const [submitting, setSubmitting] = useState(false);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const authentication: Authentication =
      method === "password"
        ? { type: "password", password }
        : {
            type: "privateKey",
            privateKey,
            passphrase: passphrase || null,
          };
    setSubmitting(true);
    void onConnect({
      host,
      port: Number(port),
      username,
      authentication,
      ...DEFAULT_GRID,
    }).finally(() => setSubmitting(false));
  };

  const input =
    "min-w-0 rounded border border-zinc-700 bg-zinc-900 px-3 py-2 text-base text-zinc-100 outline-none focus:border-amber-500";

  return (
    <form
      className="grid gap-2 border-t border-zinc-800 bg-zinc-950 p-3 sm:grid-cols-[minmax(0,2fr)_6rem_minmax(0,1.3fr)]"
      onSubmit={submit}
    >
      <div className="flex items-center gap-3 pb-1 sm:col-span-3">
        <img
          src={shittyLogo}
          alt="shitty logo"
          className="h-20 w-20 shrink-0 object-contain"
        />
        <div>
          <h2 className="font-semibold text-zinc-100">Connect to a host</h2>
          <p className="text-sm text-zinc-400">SSH into your machine</p>
        </div>
      </div>
      <label className="grid gap-1 text-xs text-zinc-400">
        Host
        <input
          className={input}
          value={host}
          onChange={(event) => setHost(event.currentTarget.value)}
          placeholder="server.example.com"
          required
          autoCapitalize="none"
          autoCorrect="off"
        />
      </label>
      <label className="grid gap-1 text-xs text-zinc-400">
        Port
        <input
          className={input}
          value={port}
          onChange={(event) => setPort(event.currentTarget.value)}
          type="number"
          min="1"
          max="65535"
          required
          inputMode="numeric"
        />
      </label>
      <label className="grid gap-1 text-xs text-zinc-400">
        Username
        <input
          className={input}
          value={username}
          onChange={(event) => setUsername(event.currentTarget.value)}
          required
          autoCapitalize="none"
          autoCorrect="off"
        />
      </label>
      <div
        className="flex gap-2 sm:col-span-3"
        role="group"
        aria-label="Authentication method"
      >
        {(["password", "privateKey"] as const).map((value) => (
          <button
            key={value}
            type="button"
            className={`rounded px-3 py-1.5 text-sm ${
              method === value
                ? "bg-amber-600 text-white"
                : "bg-zinc-800 text-zinc-300"
            }`}
            onClick={() => setMethod(value)}
          >
            {value === "password" ? "Password" : "Private key"}
          </button>
        ))}
      </div>
      {method === "password" ? (
        <label className="grid gap-1 text-xs text-zinc-400 sm:col-span-2">
          Password
          <input
            className={input}
            value={password}
            onChange={(event) => setPassword(event.currentTarget.value)}
            type="password"
            required
            autoComplete="current-password"
            autoFocus={defaults.configured}
          />
        </label>
      ) : (
        <>
          <label className="grid gap-1 text-xs text-zinc-400 sm:col-span-2">
            OpenSSH private key
            <textarea
              className={`${input} max-h-28 min-h-20 resize-y font-mono text-xs`}
              value={privateKey}
              onChange={(event) => setPrivateKey(event.currentTarget.value)}
              required
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
          <label className="grid gap-1 text-xs text-zinc-400">
            Passphrase (optional)
            <input
              className={input}
              value={passphrase}
              onChange={(event) => setPassphrase(event.currentTarget.value)}
              type="password"
            />
          </label>
        </>
      )}
      <button
        type="submit"
        className="rounded bg-amber-600 px-4 py-2 font-semibold text-white active:bg-amber-500 disabled:opacity-50 sm:col-start-3"
        disabled={disabled || submitting}
      >
        {submitting ? "Connecting…" : "Connect"}
      </button>
    </form>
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
