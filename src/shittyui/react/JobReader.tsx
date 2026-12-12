import { useMemo, useState } from "react";
import { jobLines, matchingLines, type JobOutput } from "../core";

const pageSize = 100;

/** Mount by host job ID. No launch, input or reuse action is implied by a job label. */
export function JobReader({
  output,
  copy,
}: {
  output: JobOutput;
  copy: (text: string) => Promise<void>;
}) {
  const [query, search] = useState("");
  const [page, jump] = useState(0);
  const [message, announce] = useState("");
  const lines = useMemo(() => jobLines(output), [output]);
  const hits = useMemo(() => matchingLines(lines, query), [lines, query]);
  const start = page * pageSize;
  const visible = hits.slice(start, start + pageSize);
  async function write(text: string, label: string) {
    try {
      await copy(text);
      announce(label + " copied");
    } catch {
      announce("Copy failed");
    }
  }
  return (
    <section className="job-reader" aria-label="Job output">
      {output.truncated && (
        <p role="status">
          Earlier output was discarded. Line numbers start at the retained text.
        </p>
      )}
      {lines.length === 0 ? (
        <p>No output.</p>
      ) : (
        <>
          <div className="job-tools">
            <input
              aria-label="Filter output"
              type="search"
              placeholder="Filter output"
              value={query}
              onChange={(event) => {
                search(event.target.value);
                jump(0);
                announce("");
              }}
            />
            <button
              disabled={!hits.length}
              onClick={() =>
                void write(
                  query ? hits.map((i) => lines[i]).join("\n") : output.text,
                  query ? "Matches" : "Output",
                )
              }
            >
              {query ? "Copy matches" : "Copy output"}
            </button>
          </div>
          <div className="job-tools" aria-live="polite">
            <span>
              {hits.length
                ? start +
                  1 +
                  "–" +
                  (start + visible.length) +
                  " of " +
                  hits.length
                : "No matches"}
            </span>
            {hits.length > pageSize && (
              <>
                <button disabled={!page} onClick={() => jump(page - 1)}>
                  Previous
                </button>
                <button
                  disabled={start + pageSize >= hits.length}
                  onClick={() => jump(page + 1)}
                >
                  Next
                </button>
              </>
            )}
            <span role="status">{message}</span>
          </div>
          <div key={JSON.stringify([page, query])} className="job-lines">
            {visible.map((i) => (
              <div key={i} className="job-line">
                <button
                  aria-label={"Copy line " + (i + 1)}
                  title="Copy line"
                  onClick={() => void write(lines[i]!, "Line " + (i + 1))}
                >
                  {i + 1}
                </button>
                <code>{lines[i]}</code>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
