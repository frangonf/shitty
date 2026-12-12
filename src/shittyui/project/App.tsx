import { useEffect, useRef, useState } from "react";
import { jobFragment, readJobLocation } from "./location";
import { JobReader, type JobOutput } from "../embed";
import { copyTextToClipboard } from "../../terminal/clipboard";
import {
  hostWorkspace,
  PottyPanel,
  type Workspace,
  type Overview,
  type Job,
} from "./sdk.mjs";

function status(job: Job) {
  return job.signal
    ? "Signal " + job.signal
    : job.exitCode === 0
      ? "Exit 0"
      : "Exit " + job.exitCode;
}

function Result({
  workspace,
  job,
  line,
}: {
  workspace: Workspace;
  job: Job;
  line: number | undefined;
}) {
  const [output, setOutput] = useState<JobOutput | null>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    if (job.captured) {
      void workspace
        .transcript(job.id)
        .then((result) => {
          if (active) setOutput(result);
        })
        .catch(() => {
          if (active) setFailed(true);
        });
    }
    return () => {
      active = false;
    };
  }, [workspace, job.id, job.captured, attempt]);
  return (
    <>
      <div className="heading">
        <h2>{job.name}</h2>
        <strong data-failed={!!(job.exitCode || job.signal)}>
          {status(job)}
        </strong>
      </div>
      <p className="muted">
        {new Date(job.ended).toLocaleString()} ·{" "}
        {Math.max(0, job.ended - job.started)} ms
      </p>
      {!job.captured ? (
        <p>
          Only the job summary is available. Plain output requires an explicit
          capture at launch.
        </p>
      ) : failed ? (
        <p role="alert">
          Could not read this job. Check gateway task access.{" "}
          <button
            onClick={() => {
              setFailed(false);
              retry(attempt + 1);
            }}
          >
            Retry
          </button>
        </p>
      ) : output === null ? (
        <p>This output is no longer retained.</p>
      ) : output ? (
        <JobReader
          output={output}
          copy={copyTextToClipboard}
          initialLine={line}
          lineLink={(n) =>
            location.origin + "/" + jobFragment({ id: job.id, line: n })
          }
        />
      ) : (
        <p role="status">Reading output…</p>
      )}
    </>
  );
}

function Session({
  workspace,
  session,
}: {
  workspace: Workspace;
  session: Overview["sessions"][number];
}) {
  const [mode, setMode] = useState<"watch" | "request" | "control" | "error">(
    "watch",
  );
  if (mode === "error")
    return (
      <p role="alert">
        Terminal disconnected or busy.{" "}
        <button onClick={() => setMode("watch")}>Watch again</button>
      </p>
    );
  const watch = mode === "watch";
  return (
    <>
      <div className="heading">
        <h2>{session.name}</h2>
        <span>
          {watch
            ? "Watching"
            : mode === "request"
              ? "Requesting control…"
              : "Controlling"}
        </span>
        {watch ? (
          <button
            disabled={session.attached}
            onClick={() => setMode("request")}
          >
            {session.attached ? "In use elsewhere" : "Take control"}
          </button>
        ) : (
          <button onClick={() => setMode("watch")}>Release control</button>
        )}
      </div>
      <div className="screen">
        <PottyPanel
          workspace={workspace}
          sessionId={session.id}
          observe={watch}
          onEvent={(e) => {
            if (e.type === "error" || e.type === "exit") setMode("error");
            if (e.type === "ready" && !watch)
              setMode(e.readOnly ? "watch" : "control");
          }}
        />
      </div>
    </>
  );
}

function Project({
  workspace,
  initial,
  leave,
}: {
  workspace: Workspace;
  initial: Overview;
  leave: () => void;
}) {
  const [info, update] = useState(initial);
  const [target, clearTarget] = useState(() => readJobLocation(location.hash));
  const [id, select] = useState<string | null>(target?.id ?? null);
  const [filter, failures] = useState(false);
  const [offline, markOffline] = useState(false);
  useEffect(() => {
    let active = true;
    let timer: number;
    async function refresh() {
      try {
        const next = await workspace.list();
        if (active) {
          update(next);
          markOffline(false);
        }
      } catch {
        if (active) markOffline(true);
      }
      if (active) timer = window.setTimeout(() => void refresh(), 2000);
    }
    timer = window.setTimeout(() => void refresh(), 2000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [workspace]);
  const history = info.history ?? [];
  const jobs = history.filter((j) => !filter || j.signal || j.exitCode);
  const job = history.find((j) => j.id === id);
  const session = !target && info.sessions.find((s) => s.id === id);
  function open(next: string | null) {
    if (target) {
      clearTarget(null);
      window.history.replaceState(null, "", location.pathname);
    }
    select(next);
  }
  return (
    <main>
      <header>
        <span className="brand">❯_</span>
        <h1>{info.project}</h1>
        <span role="status" data-offline={offline}>
          {offline ? "Reconnecting…" : "Connected"}
        </span>
        <button onClick={leave}>Disconnect</button>
      </header>
      <div className="workspace" data-open={!!id}>
        <aside>
          <h2>Live sessions</h2>
          {!info.sessions.length && <p>No live sessions</p>}
          {info.sessions.map((s) => (
            <button
              key={s.id}
              aria-pressed={id === s.id}
              onClick={() => open(s.id)}
            >
              <b>{s.name}</b>
              <small>{s.attached ? "In use" : "Detached"}</small>
            </button>
          ))}
          <div className="heading">
            <h2>Recent jobs</h2>
            <button aria-pressed={filter} onClick={() => failures(!filter)}>
              Failed only
            </button>
          </div>
          {!jobs.length && (
            <p>{filter ? "No failed jobs" : "No completed jobs"}</p>
          )}
          {jobs.map((j) => (
            <button
              key={j.id}
              aria-pressed={id === j.id}
              onClick={() => open(j.id)}
            >
              <b>
                {j.name}
                <small>{new Date(j.ended).toLocaleTimeString()}</small>
              </b>
              <small data-failed={!!(j.exitCode || j.signal)}>
                {status(j)}
              </small>
            </button>
          ))}
        </aside>
        <article>
          <button className="back" onClick={() => open(null)}>
            ← All sessions and jobs
          </button>
          {job ? (
            <Result
              key={job.id}
              job={job}
              workspace={workspace}
              line={target?.line}
            />
          ) : session ? (
            <Session key={session.id} workspace={workspace} session={session} />
          ) : (
            <p className="empty">
              {id
                ? "This session or job is no longer listed."
                : "Choose a live session to watch or a job to inspect."}
            </p>
          )}
        </article>
      </div>
    </main>
  );
}

export function App() {
  const [connection, connect] = useState<{
    workspace: Workspace;
    initial: Overview;
  } | null>(null);
  const [pending, wait] = useState(false);
  const [error, report] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  async function submit() {
    if (pending || !field.current) return;
    wait(true);
    report(false);
    let workspace: Workspace | undefined;
    try {
      workspace = hostWorkspace(field.current.value.trim());
      field.current.value = "";
      const initial = await workspace.list();
      connect({ workspace, initial });
    } catch {
      if (field.current) field.current.value = "";
      report(true);
      await workspace?.dispose().catch(() => {});
    } finally {
      wait(false);
    }
  }
  if (connection)
    return (
      <Project
        {...connection}
        leave={() => {
          window.history.replaceState(null, "", location.pathname);
          connect(null);
          void connection.workspace.dispose().catch(() => {});
        }}
      />
    );
  return (
    <main className="welcome">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        autoComplete="off"
      >
        <span className="brand">❯_</span>
        <h1>Open a Potty project</h1>
        <p>
          {readJobLocation(location.hash)
            ? "Connect to the original project to open the linked output line."
            : "Watch a terminal or inspect captured job output in ShittyUI."}
        </p>
        <label htmlFor="private-link">Private loopback link</label>
        <input
          id="private-link"
          type="password"
          autoComplete="off"
          ref={field}
          disabled={pending}
          required
          placeholder="http://127.0.0.1:…/#…"
        />
        <p className="muted">
          Use the link printed by potty web. It grants shell access and stays in
          memory until you disconnect.
        </p>
        {error && (
          <p role="alert">
            Connection failed. Check the link, gateway and allowed app origin.
          </p>
        )}
        <button disabled={pending}>
          {pending ? "Connecting…" : "Connect to project"}
        </button>
      </form>
    </main>
  );
}
