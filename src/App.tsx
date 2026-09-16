import { Channel, invoke } from "@tauri-apps/api/core";
import {
  useCallback,
  useEffect,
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
import { CommandBlocks, type CommandBlock } from "./terminal/CommandBlocks";
import { KeyBar } from "./terminal/KeyBar";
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
  showsCompletedBlocks,
  type TerminalViewMode,
} from "./terminal/terminalViewMode";
import { resolveTerminalViewport } from "./terminal/viewportLayout";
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

function App() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [blocks, setBlocks] = useState<CommandBlock[]>([]);
  const [viewMode, setViewMode] = useState<TerminalViewMode>("blocks");
  const [connectedHost, setConnectedHost] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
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
  const [viewport, setViewport] = useState(() =>
    resolveTerminalViewport(window.visualViewport, window.innerHeight),
  );
  const grid = useRef<GridDimensions>(DEFAULT_GRID);
  const pendingResize = useRef<GridDimensions | null>(null);
  const resizeInFlight = useRef(false);
  const terminalInput = useRef<TerminalInputHandle | null>(null);
  const blocksScroll = useRef<HTMLDivElement | null>(null);
  const lastTailedBlock = useRef<number | null>(null);
  const headerSwipe = useRef<{
    pointerId: number;
    x: number;
    y: number;
  } | null>(null);
  const wantedFrame = useRef(0);
  const pulledFrame = useRef(0);
  const framePulling = useRef(false);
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
  const showCompletedBlocks = showsCompletedBlocks(
    viewMode,
    alternateScreen,
    blocks.length,
  );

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

  useEffect(() => {
    if (sessionId !== null) return;
    let active = true;
    void invoke<ArrayBuffer>("demo_snapshot")
      .then((bytes) => {
        if (active) setSnapshot(decodeSnapshot(bytes));
      })
      .catch(() => {
        if (active) setSnapshot(demoSnapshot());
      });
    return () => {
      active = false;
    };
  }, [sessionId]);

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
            setSnapshot(decodeSnapshot(bytes));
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
  }, [session.frameRevision, sessionId]);

  useEffect(() => {
    if (sessionId === null) return;
    let active = true;
    void invoke<CommandBlock[]>("session_blocks", { sessionId })
      .then((completed) => {
        if (active && sessionIdRef.current === sessionId) setBlocks(completed);
      })
      .catch((error) => {
        if (active && sessionIdRef.current === sessionId) {
          setConnectError(String(error));
        }
      });
    return () => {
      active = false;
    };
  }, [session.blockRevision, sessionId]);

  useEffect(() => {
    if (blocks.length === 0) {
      lastTailedBlock.current = null;
      return;
    }
    if (!showCompletedBlocks) return;
    const latestBlock = blocks.at(-1)?.id ?? null;
    if (latestBlock === lastTailedBlock.current) return;
    lastTailedBlock.current = latestBlock;
    const animationFrame = requestAnimationFrame(() => {
      const container = blocksScroll.current;
      if (container) container.scrollTop = container.scrollHeight;
    });
    return () => cancelAnimationFrame(animationFrame);
  }, [blocks, showCompletedBlocks]);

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

  const sendKey = useCallback((input: KeyInput): void => {
    const activeSession = sessionIdRef.current;
    if (activeSession === null) return;
    void invoke("session_key", { sessionId: activeSession, input }).catch(
      (error) => setConnectError(String(error)),
    );
  }, []);

  const sendText = useCallback((text: string): void => {
    const activeSession = sessionIdRef.current;
    if (activeSession === null || text === "") return;
    void invoke("session_text", { sessionId: activeSession, text }).catch(
      (error) => setConnectError(String(error)),
    );
  }, []);

  const sendPaste = useCallback((text: string): void => {
    const activeSession = sessionIdRef.current;
    if (activeSession === null || text === "") return;
    void invoke("session_paste", { sessionId: activeSession, text }).catch(
      (error) => setConnectError(String(error)),
    );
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
      if (sessionIdRef.current === null) return;
      pendingResize.current = dimensions;
      void drainResize();
    },
    [drainResize],
  );

  const connect = async (options: ConnectOptions): Promise<void> => {
    setConnectError(null);
    setConnectedHost(null);
    setBlocks([]);
    dispatch({ type: "reset" });
    let endedBeforeCommandReturned = false;
    const events = new Channel<SessionEvent>();
    events.onmessage = (event) => {
      dispatch(event);
      if (event.type === "error") setConnectError(event.message);
      if (event.type === "clipboardDenied") {
        setConnectError("Remote clipboard write blocked by policy.");
      }
      if (event.type === "bell") navigator.vibrate?.(30);
      if (event.type === "status" && event.status === "disconnected") {
        endedBeforeCommandReturned = true;
        sessionIdRef.current = null;
        setSessionId(null);
        setConnectedHost(null);
        setSettingsOpen(false);
        setBlocks([]);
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
      terminalInput.current?.focus();
    } catch (error) {
      setConnectError(String(error));
    }
  };

  const disconnect = (): void => {
    if (sessionId === null) return;
    setBlocks([]);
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

      {blocks.length > 0 && (
        <div
          ref={blocksScroll}
          hidden={!showCompletedBlocks}
          className="max-h-[45%] shrink-0 overflow-y-auto bg-zinc-950"
        >
          <CommandBlocks blocks={blocks} />
        </div>
      )}

      <TerminalView
        snapshot={snapshot}
        hasCompletedBlocks={showCompletedBlocks}
        onGridSize={onGridSize}
        onFocusInput={() => terminalInput.current?.focus()}
        onMouse={sendMouse}
        onScroll={scrollTerminal}
      />

      {connectError && (
        <div className="border-t border-red-900 bg-red-950 px-3 py-2 text-sm text-red-200">
          {connectError}
        </div>
      )}

      {connected ? (
        <KeyBar
          onKey={(input) => {
            terminalInput.current?.reset();
            sendKey(input);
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
        onKey={sendKey}
        onText={sendText}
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
