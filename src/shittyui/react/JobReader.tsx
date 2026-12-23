import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { jobLines, matchingLines, type JobOutput } from "@shittyui/core";

const pageSize = 100;

/** Mount by host job ID. No launch, input or reuse action is implied by a job label. */
export function JobReader({
  output,
  copy,
  diff = false,
  initialLine,
  lineLink,
}: {
  output: JobOutput;
  diff?: boolean;
  initialLine?: number | undefined;
  lineLink?: (line: number) => string;
  copy: (text: string) => Promise<void>;
}) {
  const [query, search] = useState("");
  const lines = useMemo(() => jobLines(output), [output]);
  const valid =
    initialLine !== undefined &&
    Number.isSafeInteger(initialLine) &&
    initialLine >= 1 &&
    initialLine <= lines.length;
  const [page, jump] = useState(
    valid ? Math.floor((initialLine - 1) / pageSize) : 0,
  );
  const target = useRef<HTMLDivElement>(null);
  const [message, announce] = useState("");
  useLayoutEffect(() => {
    target.current?.scrollIntoView({ block: "center" });
  }, []);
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
      {initialLine !== undefined && !valid && (
        <p role="alert">That line is outside the retained output.</p>
      )}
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
                  query ? "Matches" : diff ? "Diff" : "Output",
                )
              }
            >
              {query ? "Copy matches" : diff ? "Copy diff" : "Copy output"}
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
              <div
                key={i}
                className="job-line"
                data-change={
                  diff
                    ? lines[i]?.startsWith("+")
                      ? "add"
                      : lines[i]?.startsWith("-")
                        ? "remove"
                        : undefined
                    : undefined
                }
                data-target={initialLine === i + 1}
                ref={initialLine === i + 1 ? target : null}
              >
                <button
                  aria-label={"Copy line " + (i + 1)}
                  title="Copy line"
                  onClick={() => void write(lines[i]!, "Line " + (i + 1))}
                >
                  {i + 1}
                </button>
                <code>{lines[i]}</code>
                {lineLink && (
                  <button
                    className="link"
                    aria-label={"Copy link to line " + (i + 1)}
                    title="Copy a link without credentials"
                    onClick={() =>
                      void write(lineLink(i + 1), "Link to line " + (i + 1))
                    }
                  >
                    <svg
                      aria-hidden="true"
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    >
                      <path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2" />
                    </svg>
                  </button>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
