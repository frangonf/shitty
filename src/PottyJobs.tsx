import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { JobReader } from "@shittyui/react";
import type { JobOutput } from "@shittyui/core";
import { copyTextToClipboard } from "./terminal/clipboard";

interface Job {
  id: string;
  name: string;
  ended: number | null;
  exitCode: number | null;
  signal: number | null;
  captured: boolean;
}

const action =
  "min-h-11 rounded border border-zinc-700 px-3 text-sm disabled:opacity-50";
function status(job: Job) {
  if (job.ended === null) return "Running";
  if (job.signal) return "Signal " + job.signal;
  return job.exitCode === null ? "Exit unknown" : "Exit " + job.exitCode;
}

export function PottyJobs({ sessionId }: { sessionId: number }) {
  const [project, setProject] = useState("");
  const [jobs, update] = useState<Job[] | null>(null);
  const [selected, select] = useState<Job | null>(null);
  const [output, show] = useState<JobOutput | null>(null);
  const [busy, wait] = useState(false);
  const [note, announce] = useState("");
  const generation = useRef(0);

  function clear() {
    generation.current++;
    wait(false);
    select(null);
    show(null);
    announce("");
    update(null);
  }
  useEffect(() => {
    function lock() {
      clear();
      setProject("");
    }
    window.addEventListener("shitty:vault-locked", lock);
    return () => {
      window.removeEventListener("shitty:vault-locked", lock);
    };
  }, []);

  async function load(job: Job | null) {
    const request = ++generation.current;
    wait(true);
    show(null);
    select(job);
    announce("");
    try {
      if (job === null) {
        const rows = await invoke<Job[]>("potty_jobs", { project, sessionId });
        if (generation.current === request) update(rows);
      } else {
        const data = await invoke<{ id: string; transcript: JobOutput | null }>(
          "potty_result",
          { project, sessionId, id: job.id },
        );
        if (generation.current !== request) return;
        if (data.id !== job.id || !data.transcript)
          announce("Output is no longer available.");
        else show(data.transcript);
      }
    } catch {
      if (generation.current === request) {
        if (job === null) update(null);
        announce(
          "Could not read the project. Check the directory, Potty version and SSH connection.",
        );
      }
    } finally {
      if (generation.current === request) wait(false);
    }
  }
  const valid = /^\/[a-zA-Z0-9_ ./-]*$/u.test(project);
  return (
    <details
      className="remote-jobs border-t border-zinc-800 py-2 text-sm"
      onToggle={(event) => {
        if (!event.currentTarget.open) clear();
      }}
    >
      <summary className="py-3">Potty project jobs</summary>
      <p className="mb-2 text-zinc-400">
        Read jobs from a running Potty project on this SSH host. Only jobs
        started with --capture can include output.
      </p>
      <label>
        Remote project directory
        <input
          className="my-2 block min-h-11 w-full rounded border border-zinc-700 bg-zinc-950 px-3"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="/home/dev/project"
          value={project}
          maxLength={1024}
          onChange={(event) => {
            clear();
            setProject(event.target.value);
          }}
        />
      </label>
      {project && !valid && (
        <p>
          Use an absolute path with letters, digits, spaces, /, _, - or dots.
        </p>
      )}
      <button
        className={action}
        disabled={busy || !valid}
        onClick={() => void load(null)}
      >
        {busy ? "Reading…" : jobs ? "Refresh jobs" : "List jobs"}
      </button>
      {note && <p role="status">{note}</p>}
      {jobs?.length === 0 && (
        <p>No current or retained jobs in this project.</p>
      )}
      {selected ? (
        <section>
          <div className="my-2 flex items-center justify-between gap-2">
            <strong className="min-w-0 break-all">
              {selected.name} · {status(selected)}
            </strong>
            <button
              className={action + " shrink-0"}
              onClick={() => {
                generation.current++;
                wait(false);
                select(null);
                show(null);
                announce("");
              }}
            >
              Back to jobs
            </button>
          </div>
          {output && <JobReader output={output} copy={copyTextToClipboard} />}
        </section>
      ) : (
        jobs?.map((job) => (
          <button
            key={job.id}
            className={
              action +
              " mt-2 flex w-full items-center justify-between gap-2 text-left"
            }
            disabled={!job.captured || busy}
            onClick={() => void load(job)}
          >
            <span className="min-w-0 break-all">
              {job.name}
              <small className="block text-zinc-400">
                {job.ended === null
                  ? "Live"
                  : new Date(job.ended).toLocaleString() +
                    (job.captured ? "" : " · Summary only")}
              </small>
            </span>
            <span
              className={
                "shrink-0 " + (job.exitCode || job.signal ? "text-red-300" : "")
              }
            >
              {status(job)}
            </span>
          </button>
        ))
      )}
    </details>
  );
}
