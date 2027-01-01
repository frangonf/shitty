import { useState } from "react";
import type { CommandItem, ShittyUiSnapshot } from "@shittyui/core";
import {
  excerpt,
  fileLimit,
  readResults,
  resultLimit,
  serializeResults,
  type SavedResult,
} from "./portableResults";

export function PortableResults({
  snapshot,
}: {
  snapshot: ShittyUiSnapshot | null;
}) {
  const available =
    snapshot?.items
      .filter(
        (item): item is CommandItem =>
          item.kind === "command" &&
          item.phase === "completed" &&
          item.exitStatus !== null &&
          item.output.length > 0,
      )
      .reverse() ?? [];
  const [results, setResults] = useState<SavedResult[]>([]);
  const [opened, setOpened] = useState<SavedResult[]>([]);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  async function open(file: File) {
    setError("");
    setReading(true);
    setOpened([]);
    try {
      if (file.size > fileLimit) throw Error();
      const data = await file.arrayBuffer();
      setOpened(
        readResults(new TextDecoder("utf-8", { fatal: true }).decode(data)),
      );
    } catch {
      setError("Choose a valid guest results file up to 256 KiB.");
    } finally {
      setReading(false);
    }
  }
  function save() {
    setError("");
    try {
      const file = new Blob([serializeResults(results)], {
        type: "application/json",
      });
      const link = document.createElement("a");
      link.download = "guest-results.json";
      link.href = URL.createObjectURL(file);
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Unable to save the file.",
      );
    }
  }
  function edit(
    index: number,
    change: Partial<Pick<SavedResult, "label" | "text">>,
  ) {
    setResults(
      results.map((result, i) =>
        i === index ? { ...result, ...change } : result,
      ),
    );
  }
  return (
    <section className="guest-results" aria-label="Portable results">
      <h3>Portable results</h3>
      <p>
        Save up to eight captured results, 256 KiB in total. Review the plain
        text and remove private information, including any echoed input. The
        file is unencrypted.
      </p>
      {available.length > 0 ? (
        <label>
          Add captured output
          <select
            value=""
            disabled={results.length >= resultLimit}
            onChange={(event) => {
              const item = available.find(
                (entry) => String(entry.id) === event.target.value,
              );
              if (item) setResults([...results, excerpt(item)]);
            }}
          >
            <option value="">Choose a result…</option>
            {available.map((item) => (
              <option key={item.id} value={item.id}>
                #{item.id} · {item.command.slice(0, 60)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p>Enable Capture output and finish a command to add a result.</p>
      )}
      {results.map((result, index) => (
        <fieldset key={index}>
          <legend>
            Exit {result.exitStatus}
            {result.truncated ? " · truncated" : ""}
          </legend>
          <label>
            Result label
            <input
              maxLength={80}
              value={result.label}
              onChange={(e) => edit(index, { label: e.target.value })}
            />
          </label>
          <label>
            Text to save
            <textarea
              rows={4}
              maxLength={65536}
              value={result.text}
              onChange={(e) => edit(index, { text: e.target.value })}
            />
          </label>
          <button
            onClick={() => setResults(results.filter((_, i) => i !== index))}
          >
            Remove result
          </button>
        </fieldset>
      ))}
      {results.length > 0 && (
        <button className="run" onClick={save}>
          Download reviewed results
        </button>
      )}
      <label>
        Open results file
        <input
          type="file"
          accept=".json,application/json"
          disabled={reading}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void open(file);
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      {opened.length > 0 && (
        <>
          <h3>Imported · Read only</h3>
          {opened.map((item, index) => (
            <article key={index}>
              <strong>{item.label}</strong> · exit {item.exitStatus}
              {item.truncated ? " · truncated" : ""}
              <pre>{item.text}</pre>
            </article>
          ))}
          <button onClick={() => setOpened([])}>Close imported results</button>
        </>
      )}
    </section>
  );
}
