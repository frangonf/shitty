import { useState } from "react";
import { jobLines, type ResultPlugin, type ToolResult } from "@shittyui/core";
import { JobReader } from "./JobReader.js";
import { ResultViews } from "./ResultViews.js";

export function ToolReport({
  result,
  copy,
  resultPlugins,
}: {
  result: ToolResult;
  copy: (text: string) => Promise<void>;
  resultPlugins?: readonly ResultPlugin[] | undefined;
}) {
  const [open, expand] = useState(false);
  const [diff, select] = useState(!result.text && !!result.diff);
  const text = diff ? result.diff : result.text;
  const incomplete = diff ? result.diffTruncated : result.truncated;
  return (
    <section className="remote-jobs tool-report">
      <button
        className="tool-summary"
        aria-expanded={open}
        onClick={() => expand(!open)}
      >
        <span>
          {open ? "▾" : "▸"} {result.name || "Tool"} {result.path}
        </span>
        <strong data-failed={result.failed}>
          {result.failed ? "Failed" : "Finished"}
          {result.diff ? " · Diff" : ""}
        </strong>
      </button>
      {open && (
        <>
          {result.diff && (
            <div className="job-tools">
              <button aria-pressed={!diff} onClick={() => select(false)}>
                Output
              </button>
              <button aria-pressed={diff} onClick={() => select(true)}>
                Diff
              </button>
            </div>
          )}
          {incomplete && (
            <p role="status">Only part of this tool response is available.</p>
          )}
          {!diff && resultPlugins?.length && text && text.length <= 65536 ? (
            <ResultViews
              plugins={resultPlugins}
              output={jobLines({
                text: text.replaceAll("\r\n", "\n"),
                truncated: !!incomplete,
              })}
              truncated={!!incomplete}
            />
          ) : null}
          <JobReader
            key={diff ? "diff" : "text"}
            output={{ text, truncated: false }}
            copy={copy}
            diff={diff}
          />
        </>
      )}
    </section>
  );
}
