import { useEffect, useRef, useState, memo } from "react";
import type { AgentEvent } from "./agentState";
import type { useAgents } from "./useAgents";
const button =
  "min-h-11 rounded-lg border border-zinc-700 px-3 text-sm disabled:opacity-50";
function AgentText({ text }: { text: string }) {
  return (
    <div className="break-words whitespace-pre-wrap">
      {text.split("```").map((part, i) =>
        i % 2 ? (
          <pre
            key={i}
            className="terminal-font my-2 overflow-auto rounded bg-zinc-900 p-3 text-xs"
          >
            {part}
          </pre>
        ) : (
          <span key={i}>
            {part
              .split(/(\*\*[^*\n]+\*\*)/gu)
              .map((token, j) =>
                token.startsWith("**") && token.endsWith("**") ? (
                  <strong key={j}>{token.slice(2, -2)}</strong>
                ) : (
                  token
                ),
              )}
          </span>
        ),
      )}
    </div>
  );
}

const Entry = memo(function Entry({ entry }: { entry: AgentEvent }) {
  switch (entry.kind) {
    case "text":
      return <AgentText text={entry.text} />;
    case "user":
      return (
        <p className="ml-8 rounded-xl bg-zinc-800 p-3 break-words whitespace-pre-wrap">
          {entry.text}
        </p>
      );
    case "tool":
      return (
        <p className="font-mono text-xs break-all text-amber-400">
          {entry.text} {entry.path}
        </p>
      );
    case "result":
      return (
        <details className="rounded-lg border border-zinc-700 p-3">
          <summary>
            {entry.failed ? "Tool failed" : "Tool result"}
            {entry.diff ? " · View diff" : ""}
          </summary>
          <pre className="max-h-80 overflow-auto text-xs">{entry.text}</pre>
          {entry.diff && (
            <pre className="max-h-80 overflow-auto text-xs">
              {entry.diff.split("\n").map((line, i) => (
                <span
                  key={i}
                  className={
                    line.startsWith("+")
                      ? "block text-emerald-400"
                      : line.startsWith("-")
                        ? "block text-red-400"
                        : "block"
                  }
                >
                  {line}
                </span>
              ))}
            </pre>
          )}
        </details>
      );
    case "closed":
    case "error":
      return (
        <p role="alert" className="text-red-300">
          {entry.text || "Agent stopped"}
        </p>
      );
    default:
      return null;
  }
});

export function Agent({
  sessionId,
  destination,
  agents,
}: {
  sessionId: number;
  destination: string;
  agents: ReturnType<typeof useAgents>;
}) {
  const state = agents.states.get(sessionId);
  const [message, setMessage] = useState("");
  const answer = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const question = state?.questions[0];
  useEffect(() => {
    if (list.current && following.current)
      list.current.scrollTop = list.current.scrollHeight;
  }, [state]);
  useEffect(() => {
    function back(event: Event) {
      event.preventDefault();
      event.stopImmediatePropagation();
      agents.hide();
    }
    window.addEventListener("shitty:back", back, true);
    return () => window.removeEventListener("shitty:back", back, true);
  }, [agents]);
  if (!state) return null;
  return (
    <main className="fixed inset-0 z-30 flex flex-col gap-2 bg-zinc-950 p-3 text-sm text-zinc-100">
      <header className="flex items-center gap-2">
        <button className={button} onClick={agents.hide}>
          Terminal
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="font-semibold">Pi · {state.phase}</h1>
          <p className="truncate text-xs text-zinc-400">{destination}</p>
        </div>
        {state.phase === "closed" ? (
          <button
            className={button}
            onClick={() => void agents.open(sessionId, state.directory)}
          >
            Restart
          </button>
        ) : (
          <button
            className={button}
            onClick={() => void agents.send(sessionId, { type: "close" })}
          >
            End agent
          </button>
        )}
      </header>
      <div
        ref={list}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto"
        onScroll={(event) => {
          const el = event.currentTarget;
          following.current =
            el.scrollHeight - el.clientHeight - el.scrollTop < 30;
        }}
      >
        <p className="text-xs text-zinc-400">
          Remote Pi in {state.directory || "the login directory"}. Pi can run
          tools with your account permissions. Only explicit extension questions
          appear here.
        </p>
        {state.entries.map((entry, i) => (
          <Entry key={i} entry={entry} />
        ))}
      </div>
      {question ? (
        <section
          key={question.id}
          className="max-h-[55%] space-y-2 overflow-y-auto rounded-lg bg-zinc-900 p-3"
        >
          <h2 className="font-semibold">{question.title}</h2>
          <p className="whitespace-pre-wrap">{question.text}</p>
          {question.overflow ? (
            <p>Question exceeds the display limit. Cancel to continue.</p>
          ) : question.method === "confirm" ? (
            <button
              className={button}
              onClick={() =>
                void agents.send(sessionId, {
                  type: "confirm",
                  id: question.id,
                  confirmed: true,
                })
              }
            >
              Confirm
            </button>
          ) : question.method === "select" ? (
            question.options.map((option) => (
              <button
                key={option}
                className={button}
                onClick={() =>
                  void agents.send(sessionId, {
                    type: "answer",
                    id: question.id,
                    value: option,
                  })
                }
              >
                {option}
              </button>
            ))
          ) : (
            <>
              <textarea
                aria-label="Agent answer"
                className="w-full bg-zinc-800"
                ref={answer}
                defaultValue={question.prefill}
              />
              <button
                className={button}
                onClick={() => {
                  void agents.send(sessionId, {
                    type: "answer",
                    id: question.id,
                    value: answer.current?.value ?? "",
                  });
                }}
              >
                Answer
              </button>
            </>
          )}
          <button
            className={button}
            onClick={() => {
              void agents.send(sessionId, { type: "cancel", id: question.id });
            }}
          >
            Cancel
          </button>
        </section>
      ) : (
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (state.phase !== "ready" || !message.trim()) return;
            following.current = true;
            void agents
              .send(sessionId, { type: "prompt", message })
              .then((sent) => {
                if (sent)
                  setMessage((current) => (current === message ? "" : current));
              });
          }}
        >
          <textarea
            aria-label="Message Pi"
            placeholder="Ask Pi…"
            rows={3}
            className="min-w-0 flex-1 rounded-xl bg-zinc-800 p-3 text-base"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
          {state.phase === "running" ? (
            <button
              type="button"
              className={button}
              onClick={() => void agents.send(sessionId, { type: "abort" })}
            >
              Stop
            </button>
          ) : (
            <button
              type="submit"
              className={button}
              disabled={!message.trim() || state.phase !== "ready"}
            >
              Send
            </button>
          )}
        </form>
      )}
    </main>
  );
}
