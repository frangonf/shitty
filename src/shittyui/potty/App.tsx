import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ShittyUi,
  TaskFeed,
  readerStyles,
  type ShittyUiHandle,
  type ShittyUiSnapshot,
} from "../embed";
import { copyTextToClipboard } from "../../terminal/clipboard";
import { PottyPanel, type Guest } from "./runtime.mjs";
import { LiveJob } from "./liveJob";
import { FinalScreen, LiveKeys, LiveScreen } from "./LiveScreen";
import gridStyles from "./grid.css?inline";

const examples = [
  ["ls -la /", "Explore files"],
  ["uname -a", "System info"],
  ["top", "Live processes · q to quit"],
] as const;
type ScreenResult = { text?: string; status?: string };

export function App({ guest }: { guest: Guest }) {
  const [feed] = useState(
    () => new TaskFeed({ session: "potty", epoch: guest.sessionId }),
  );
  const [snapshot, publish] = useState<ShittyUiSnapshot | null>(null);
  const [root, mount] = useState<ShadowRoot | null>(null);
  const [job, setJob] = useState<LiveJob | null>(null);
  const [interactive, setInteractive] = useState(false);
  const [classic, setClassic] = useState(false);
  const [wide, setWide] = useState(true);
  const [screens, setScreens] = useState<ReadonlyMap<number, ScreenResult>>(
    new Map(),
  );
  const keys = useRef<HTMLTextAreaElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [command, setCommand] = useState("");
  const [savedDraft, saveDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const container = useRef<HTMLDivElement>(null);
  const viewer = useRef<ShittyUiHandle>(null);
  const recalled = useRef<{ index: number; draft: string } | null>(null);
  const history =
    snapshot?.items.filter(
      (item) => item.kind === "command" && item.phase === "completed",
    ) ?? [];
  const failures = history.filter(
    (item) => item.kind === "command" && item.exitStatus,
  ).length;
  useLayoutEffect(() => {
    const el = container.current!;
    mount(el.shadowRoot ?? el.attachShadow({ mode: "open" }));
  }, []);
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, [command, interactive]);
  useEffect(() => {
    if (job || !history.length) return;
    const search = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === "r") {
        e.preventDefault();
        viewer.current?.openHistory();
      }
    };
    document.addEventListener("keydown", search);
    return () => document.removeEventListener("keydown", search);
  }, [job, history.length]);

  function stage(value: string) {
    recalled.current = null;
    setCommand(value);
    viewer.current?.revealLive();
    input.current?.focus({ preventScroll: true });
    requestAnimationFrame(() =>
      input.current?.setSelectionRange(value.length, value.length),
    );
  }

  function recall(direction: -1 | 1) {
    const state = recalled.current ?? { index: history.length, draft: command };
    const index = Math.max(
      0,
      Math.min(history.length, state.index + direction),
    );
    const item = history[index];
    const value = item?.kind === "command" ? item.command : state.draft;
    stage(value);
    if (index < history.length) recalled.current = { ...state, index };
  }

  function edit(value: string) {
    const previous = recalled.current?.draft ?? command;
    if (previous && previous !== value) saveDraft(savedDraft ?? previous);
    stage(value);
  }
  function restoreDraft() {
    if (savedDraft === null) return;
    stage(savedDraft);
    saveDraft(null);
  }

  async function run(value: string) {
    if (job || !value.trim()) return;
    setError("");
    let current: ShittyUiSnapshot;
    try {
      current = feed.start(value, guest.directory || null);
    } catch (reason) {
      setError(String(reason));
      return;
    }
    viewer.current?.revealLive();
    recalled.current = null;
    if (value === command) {
      setCommand(savedDraft ?? "");
      saveDraft(null);
    }
    const id = current.items.at(-1)!.id;
    const process = new LiveJob(value, guest.openPty, setError);
    setJob(process);
    // Keep the editor mounted for short commands. The PTY runs immediately.
    const show = window.setTimeout(() => {
      publish(current);
      setInteractive(true);
    }, 160);
    const result = await process.done;
    clearTimeout(show);
    try {
      const finished = feed.finish(id, result);
      const screen = process.lastScreen();
      const stopped = "error" in result && result.error === "Stopped by user.";
      setScreens((previous) => {
        const next = new Map(
          [...previous].filter(([key]) =>
            finished.items.some((item) => item.id === key),
          ),
        );
        if (stopped) next.set(id, { status: "Shell stopped" });
        else if (!("error" in result) && screen) next.set(id, { text: screen });
        return next;
      });
      publish(finished);
      if (!guest.sessionId)
        setError(
          "Shell ended. Your next command starts a new shell in the same guest.",
        );
    } catch (reason) {
      setError(String(reason));
    } finally {
      setClassic(false);
      setInteractive(false);
      setJob(null);
      requestAnimationFrame(() =>
        input.current?.focus({ preventScroll: true }),
      );
    }
  }

  return (
    <main aria-label="ShittyUI commands">
      <header className="topbar">
        <h1>
          <span className="mark" aria-hidden="true">
            ❯_
          </span>{" "}
          ShittyUI
        </h1>
        <span className="engine" title="Potty · Unkernel Linux">
          Browser Linux
        </span>
        <div className="tools">
          {interactive && job ? (
            <>
              {!classic && (
                <button
                  aria-pressed={wide}
                  onClick={() => setWide(!wide)}
                  title="Keep at least 80 columns and pan horizontally"
                >
                  80 cols
                </button>
              )}
              <button
                onClick={() => {
                  setClassic(!classic);
                  requestAnimationFrame(() => {
                    const el = classic
                      ? keys.current
                      : document.querySelector<HTMLTextAreaElement>(
                          ".terminal textarea",
                        );
                    el?.focus({ preventScroll: true });
                  });
                }}
              >
                {classic ? "ShittyUI" : "Terminal"}
              </button>
            </>
          ) : (
            <>
              {failures > 0 && (
                <button
                  className="failed"
                  onClick={() => viewer.current?.openHistory("failed")}
                >
                  {failures} failed
                </button>
              )}
              <button
                disabled={!history.length}
                aria-label="Search history"
                title="Search commands and output (Ctrl+R)"
                onClick={() => viewer.current?.openHistory()}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <path d="M3 3v6h6M3 9a9 9 0 1 1 0 6M12 7v5l3 2" />
                </svg>{" "}
                History
              </button>
            </>
          )}
        </div>
      </header>
      <section ref={container} className="reader" hidden={classic} />
      {root &&
        createPortal(
          <>
            <style>
              {readerStyles}
              {gridStyles}
            </style>
            {snapshot && (
              <ShittyUi
                ref={viewer}
                snapshot={snapshot}
                externalHistory
                renderRunning={() =>
                  job && !classic
                    ? {
                        output: [],
                        surface: (
                          <LiveScreen
                            job={job}
                            wide={wide}
                            viewer={viewer}
                            reader={container}
                            keys={keys}
                          />
                        ),
                      }
                    : null
                }
                renderCompleted={(item) => {
                  const screen = screens.get(item.id);
                  return screen
                    ? {
                        ...(screen.status ? { status: screen.status } : {}),
                        surface: screen.text ? (
                          <FinalScreen text={screen.text} />
                        ) : null,
                      }
                    : null;
                }}
                onStageCommand={!job ? edit : undefined}
                onCopy={copyTextToClipboard}
                theme="dark"
              />
            )}
          </>,
          root,
        )}
      {job && classic && (
        <div className="terminal">
          <PottyPanel
            workspace={guest.workspace}
            sessionId={guest.sessionId}
            style={{ height: "100%", minHeight: 0 }}
            onEvent={(event) => {
              if (event.type === "error")
                setError(event.message ?? "Disconnected");
            }}
          />
        </div>
      )}
      {!snapshot && (
        <section className="welcome">
          <div className="intro">
            <div className="eyebrow">
              <span /> SHELL READY
            </div>
            <h2>Run a Linux command</h2>
            <p>
              Start typing below or try a command. Files and history last until
              you reload this tab.
            </p>
            <div className="examples">
              {examples.map(([value, label]) => (
                <button
                  key={value}
                  disabled={!!job}
                  onClick={() => void run(value)}
                >
                  <code>{value}</code>
                  <span>{label}</span>
                  <b aria-hidden="true">↵</b>
                </button>
              ))}
            </div>
          </div>
        </section>
      )}
      {error && (
        <div role="alert">
          {error}
          <button onClick={() => setError("")} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}
      {job && interactive ? (
        <LiveKeys job={job} keys={keys} onStop={() => job.stop()} />
      ) : (
        <footer>
          <div className="location">
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path d="M2 5h8l2 3h10v12H2z" />
            </svg>
            <code title={guest.directory}>
              {guest.directory || "New shell"}
            </code>
            {savedDraft !== null ? (
              <button type="button" onClick={restoreDraft}>
                Restore draft
              </button>
            ) : (
              <span className="shortcut">Shift + Enter for a new line</span>
            )}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(command);
            }}
          >
            <span aria-hidden="true">❯</span>
            <textarea
              autoFocus
              ref={input}
              rows={1}
              aria-label="Guest command"
              spellCheck={false}
              autoCorrect="off"
              autoComplete="off"
              autoCapitalize="off"
              maxLength={16384}
              placeholder="Type a command…"
              value={command}
              onChange={(e) => {
                recalled.current = null;
                setCommand(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Escape" && savedDraft !== null) {
                  e.preventDefault();
                  restoreDraft();
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void run(command);
                } else if (
                  !e.altKey &&
                  !e.ctrlKey &&
                  !e.shiftKey &&
                  !e.metaKey &&
                  (e.key === "ArrowUp" || e.key === "ArrowDown") &&
                  history.length
                ) {
                  const el = e.currentTarget;
                  if (el.selectionStart !== el.selectionEnd) return;
                  if (
                    e.key === "ArrowUp"
                      ? command.slice(0, el.selectionStart).includes("\n")
                      : command.slice(el.selectionEnd).includes("\n")
                  )
                    return;
                  e.preventDefault();
                  recall(e.key === "ArrowUp" ? -1 : 1);
                }
              }}
            />
            {history.length > 0 && (
              <button
                type="button"
                className="recall"
                title="Recall previous command"
                aria-label="Previous command"
                onClick={() => recall(-1)}
              >
                ↑
              </button>
            )}
            <button
              className="run"
              disabled={!!job || !command.trim()}
              aria-label="Run command"
            >
              Run ↵
            </button>
          </form>
        </footer>
      )}
    </main>
  );
}
