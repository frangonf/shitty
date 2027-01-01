import { useEffect, useMemo, useState } from "react";
import { ShittyUi } from "@shittyui/react";
import { MAX_RECORDING_LENGTH, parseRecording } from "@shittyui/core";
import example from "../protocol/recording.json?raw";
import { inspect, observer } from "./inspection";

const sample = parseRecording(example, observer(false));

export function Playground() {
  const [source, setSource] = useState(sample);
  const [generation, setGeneration] = useState(0);
  const [draft, setDraft] = useState(example);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [position, setPosition] = useState(3);
  const [playing, setPlaying] = useState(false);
  const [light, setLight] = useState(false);
  const [phone, setPhone] = useState(false);
  const [gap, setGap] = useState<"none" | "dropped" | "recovered">("none");
  const agreement = useMemo(
    () => observer(typeof navigator.clipboard?.writeText === "function"),
    [],
  );
  const { reader, event } = useMemo(
    () => inspect(source, agreement, position, gap),
    [source, agreement, position, gap],
  );
  const total = source.length;
  const revision = reader.snapshot?.revision;
  const gapIndex = source.findIndex(
    ({ event }, i) =>
      i >= 2 &&
      event.type === "update" &&
      source[i - 1]?.event.type === "update",
  );
  const waiting = reader.needsSnapshot;

  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => {
      setPosition(position + 1);
      if (position + 1 >= total) setPlaying(false);
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [playing, position, total]);

  function seek(next: number) {
    setPosition(next);
    setGap("none");
    setPlaying(false);
  }
  function load(text: string) {
    try {
      const events = parseRecording(text, agreement);
      setSource(events);
      setGeneration((n) => n + 1);
      setDraft(text);
      seek(1);
      setEditing(false);
      setError("");
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Choose a valid recording.",
      );
    }
  }

  return (
    <main className="lab">
      <header className="lab-heading">
        <div>
          <h1>
            <span aria-hidden="true">❯_</span> ShittyUI <span>Playground</span>
          </h1>
          <p>
            Replay a command history and inspect each event. No shell is
            connected.
          </p>
        </div>
        <button
          className="lab-btn"
          aria-expanded={editing}
          onClick={() => {
            setPlaying(false);
            setEditing(!editing);
          }}
        >
          {editing ? "Close editor" : "Edit recording"}
        </button>
      </header>
      {editing && (
        <section className="lab-editor">
          <label htmlFor="events">Recording JSON</label>
          <p>
            Paste a local array of up to 512 ordered events. Leave out secrets.
            Nothing is uploaded.
          </p>
          <textarea
            id="events"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            value={draft}
            aria-invalid={Boolean(error)}
            onChange={(e) => {
              if (e.target.value.length > MAX_RECORDING_LENGTH) {
                setError("Recording exceeds 262,144 characters.");
                return;
              }
              setDraft(e.target.value);
              setError("");
            }}
          />
          {error && <p role="alert">{error}</p>}
          <div className="lab-tools">
            <button
              className="lab-btn primary"
              disabled={Boolean(error)}
              onClick={() => load(draft)}
            >
              Load recording
            </button>
            <button className="lab-btn" onClick={() => load(example)}>
              Restore example
            </button>
          </div>
        </section>
      )}
      <section className="lab-player" aria-label="Playback">
        <div className="lab-tools">
          <button
            className="lab-btn primary"
            disabled={total === 1 || waiting}
            onClick={() => {
              if (position === total) setPosition(1);
              setGap("none");
              setPlaying(!playing);
            }}
          >
            {playing
              ? "Pause"
              : position === total && total > 1
                ? "Replay"
                : "Play"}
          </button>
          <button className="lab-btn" onClick={() => seek(1)}>
            Reset
          </button>
          <button
            className="lab-btn"
            disabled={position === 1 || waiting}
            onClick={() => seek(position - 1)}
          >
            Back
          </button>
          <button
            className="lab-btn"
            disabled={position === total || waiting}
            onClick={() => seek(position + 1)}
          >
            Step
          </button>
        </div>
        <div className="lab-track">
          <input
            aria-label="Event position"
            type="range"
            min="1"
            max={total}
            disabled={waiting || total === 1}
            value={position}
            onChange={(e) => seek(Number(e.target.value))}
          />
          <span>
            Event {position} / {total}
          </span>
        </div>
      </section>
      <div className="lab-grid">
        <section className="lab-view" aria-label="Reader preview">
          <div className="lab-bar">
            <h2>Reader</h2>
            <div className="lab-tools">
              <button
                className="lab-btn"
                aria-pressed={phone}
                onClick={() => setPhone(!phone)}
              >
                Phone width
              </button>
              <button
                className="lab-btn"
                aria-pressed={light}
                onClick={() => setLight(!light)}
              >
                Light theme
              </button>
            </div>
          </div>
          <div className="lab-stage">
            <div className="lab-frame" data-phone={phone}>
              <ShittyUi
                key={generation}
                snapshot={reader.snapshot}
                theme={light ? "light" : "dark"}
                {...(!waiting &&
                !reader.end &&
                agreement.features.includes("copy")
                  ? {
                      onCopy: (text: string) =>
                        navigator.clipboard.writeText(text),
                    }
                  : {})}
              />
            </div>
          </div>
        </section>
        <aside className="lab-inspect">
          <div className="lab-bar">
            <h2>Event inspector</h2>
            <span className="lab-badge">{event.type}</span>
          </div>
          <dl>
            <dt>Session</dt>
            <dd>{event.session}</dd>
            <dt>Epoch</dt>
            <dd>{event.epoch}</dd>
            <dt>Reader</dt>
            <dd role="status">
              {waiting ? "Needs snapshot" : (reader.end?.reason ?? "Ready")} · r
              {revision}
            </dd>
            <dt>Features</dt>
            <dd>{agreement.features.join(" · ")}</dd>
          </dl>
          {gapIndex >= 0 && (
            <div className="lab-gap">
              <p>
                {waiting
                  ? "The update has no matching base. The last good view stays visible."
                  : gap === "recovered"
                    ? "Recovered from a full snapshot. Step to continue."
                    : "Skip event " +
                      gapIndex +
                      " to test how the reader recovers."}
              </p>
              <button
                className="lab-btn"
                onClick={() => {
                  if (waiting) setGap("recovered");
                  else {
                    seek(gapIndex + 1);
                    setGap("dropped");
                  }
                }}
              >
                {waiting ? "Recover snapshot" : "Drop update"}
              </button>
            </div>
          )}
          <pre aria-label="Event JSON" tabIndex={0}>
            {JSON.stringify(event, null, 2)}
          </pre>
        </aside>
      </div>
    </main>
  );
}
