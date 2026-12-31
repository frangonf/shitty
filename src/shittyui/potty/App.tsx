import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  ShittyUi,
  TaskFeed,
  readerStyles,
  type ShittyUiHandle,
  type ShittyUiSnapshot,
} from "../embed";
import { copyTextToClipboard } from "../../terminal/clipboard";
import { PottyPanel } from "@potty/react";
import type { Listener, TerminalView } from "@potty/session";
import type { CommandShell } from "@potty/session/guest";
import { LiveJob, type ResultNote } from "./liveJob";
import { LiveKeys, LiveScreen } from "./LiveScreen";
import gridStyles from "./grid.css?inline";

const examples = [
  ["ls -la --color=never /", "Explore files"],
  ["uname -a", "System info"],
  ["top", "Live processes · q to quit"],
] as const;

export function App({ guest }: { guest: CommandShell }) {
  const [feed] = useState(
    () => new TaskFeed({ session: "potty", epoch: guest.terminal.sessionId }),
  );
  const [snapshot, publish] = useState<ShittyUiSnapshot | null>(null);
  const [root, mount] = useState<ShadowRoot | null>(null);
  const [job, setJob] = useState<LiveJob | null>(null);
  const [interactive, setInteractive] = useState(false);
  const [classic, setClassic] = useState(false);
  const [wide, setWide] = useState(true);
  const [directory, setDirectory] = useState("/work");
  const [ended, setEnded] = useState(false);
  const [capture, setCapture] = useState(false);
  const [notes, setNotes] = useState<ReadonlyMap<number, ResultNote>>(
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
  const onEvent = useCallback<Listener>(
    (event) => {
      if (event.type === "notice") setError(event.message);
      if (event.type === "exit" || event.type === "error") {
        setEnded(true);
        setClassic(false);
        void guest.dispose();
      }
    },
    [guest],
  );
  // Each view gets a copy of every snapshot. Listen separately only while idle.
  useLayoutEffect(() => {
    if (!interactive && !classic && !ended)
      return guest.terminal.subscribe(onEvent);
  }, [guest, onEvent, interactive, classic, ended]);
  const panel = useMemo<TerminalView>(() => {
    const terminal = guest.terminal;
    // Keep the SDK's live commandId getter when switching renderers.
    return {
      sessionId: terminal.sessionId,
      readOnly: terminal.readOnly,
      get commandId() {
        return terminal.commandId;
      },
      subscribe: (listener) => terminal.subscribe(listener),
      send: (action) => {
        if (job) return job.send(action);
        if (action.type === "resize" || action.type === "scroll")
          return terminal.send(action);
        return false;
      },
    } as TerminalView;
  }, [guest, job]);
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
  }, [command, interactive, classic]);
  useEffect(() => {
    if (job || classic || !history.length) return;
    const search = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === "r") {
        e.preventDefault();
        viewer.current?.openHistory();
      }
    };
    document.addEventListener("keydown", search);
    return () => document.removeEventListener("keydown", search);
  }, [job, classic, history.length]);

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
    if (job || ended || !value.trim()) return;
    setError("");
    let current: ShittyUiSnapshot;
    try {
      current = feed.start(value, directory);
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
    const process = new LiveJob(guest, value, capture, setError);
    setJob(process);
    // Keep the editor mounted for short commands. The PTY runs immediately.
    const show = window.setTimeout(() => {
      publish(current);
      setInteractive(true);
    }, 160);
    const result = await process.done;
    clearTimeout(show);
    try {
      const finished = feed.finish(id, result.task);
      if (result.cwd !== undefined) setDirectory(result.cwd);
      if (result.ended) setEnded(true);
      setNotes((previous) => {
        const next = new Map(
          [...previous].filter(([key]) =>
            finished.items.some((item) => item.id === key),
          ),
        );
        if (result.note) next.set(id, result.note);
        return next;
      });
      publish(finished);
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
          {classic || (interactive && job) ? (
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
                      ? job
                        ? keys.current
                        : input.current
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
                            onEvent={onEvent}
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
                  const note = notes.get(item.id);
                  return note
                    ? {
                        ...(note.status ? { status: note.status } : {}),
                        surface: <p className="result-note">{note.message}</p>,
                      }
                    : null;
                }}
                onStageCommand={!job && !ended ? edit : undefined}
                onCopy={copyTextToClipboard}
                theme="dark"
              />
            )}
          </>,
          root,
        )}
      {classic && !ended && (
        <div className="terminal">
          <PottyPanel
            terminal={panel}
            onEvent={onEvent}
            style={{ height: "100%", minHeight: 0 }}
          />
        </div>
      )}
      {!snapshot && !ended && !classic && (
        <section className="welcome">
          <div className="intro">
            <div className="eyebrow">
              <span /> SHELL READY
            </div>
            <h2>Run a Linux command</h2>
            <p>
              Turn on Capture output to keep plain text in this tab, including
              echoed input. You can also view the live terminal. Guest files are
              temporary.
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
        <LiveKeys job={job} keys={keys} classic={classic} />
      ) : ended ? (
        <footer className="guest-ended">
          <span role="status">
            Guest ended. Its files are gone. Starting over clears history.
          </span>
          <button
            type="button"
            className="run"
            onClick={() => location.reload()}
          >
            Start fresh guest
          </button>
        </footer>
      ) : (
        !classic && (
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
              <code title={directory}>{directory}</code>
              <label>
                <input
                  type="checkbox"
                  checked={capture}
                  disabled={!!job}
                  onChange={(e) => setCapture(e.target.checked)}
                />
                Capture output
              </label>
              <button
                type="button"
                disabled={!!job}
                onClick={() => setClassic(true)}
              >
                Terminal
              </button>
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
        )
      )}
    </main>
  );
}
