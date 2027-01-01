import { useMemo, useState } from "react";
import {
  MAX_RESULT_PLUGINS,
  projectResult,
  ResultPluginError,
  type ResultPlugin,
} from "@shittyui/core";

export interface ResultViewsProps {
  plugins: readonly ResultPlugin[];
  output: readonly string[];
  truncated: boolean;
  showPicker?: boolean;
}

/** The host supplies a catalog. Only a deliberate selection interprets any output. */
export function ResultViews({
  plugins,
  output,
  truncated,
  showPicker = true,
}: ResultViewsProps) {
  const [selected, choose] = useState<ResultPlugin | null>(null);
  const choices = plugins.slice(0, MAX_RESULT_PLUGINS);
  const active = selected && choices.includes(selected) ? selected : null;
  const result = useMemo(() => {
    if (!active) return null;
    try {
      return projectResult(active, output, truncated);
    } catch (error) {
      return error instanceof ResultPluginError
        ? error.message
        : "Cannot display this result.";
    }
  }, [active, output, truncated]);
  if (!choices.length || (!showPicker && !active)) return null;
  return (
    <section
      aria-label="Result views"
      className="grid min-w-0 gap-2 border-b border-zinc-800 px-3 py-2 text-sm text-zinc-200"
    >
      <label className="flex min-w-0 items-center gap-2">
        <span className="shrink-0">View</span>
        <select
          aria-label="Result view"
          className="min-h-11 min-w-0 flex-1 rounded border border-zinc-700 bg-zinc-900 px-2"
          value={active?.id ?? ""}
          onChange={(event) =>
            choose(choices.find((p) => p.id === event.target.value) ?? null)
          }
        >
          <option value="">Original text</option>
          {choices.map((plugin) => (
            <option key={plugin.id} value={plugin.id}>
              {plugin.name}
            </option>
          ))}
        </select>
      </label>
      {typeof result === "string" ? (
        <p role="status" className="text-xs text-amber-400">
          {result} Original text stays available.
        </p>
      ) : (
        active &&
        result && (
          <figure aria-label={active.name} className="min-w-0">
            <figcaption className="pb-2 text-xs text-zinc-400">
              {active.view === "bars" ? "Bars" : "Table"} · {result.rows.length}{" "}
              {result.rows.length === 1 ? "row" : "rows"} · All output
            </figcaption>
            <div className="overflow-x-auto overscroll-x-contain">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr>
                    {active.columns.map((column) => (
                      <th
                        key={column.key}
                        scope="col"
                        className="p-1 wrap-anywhere"
                      >
                        {column.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map(({ cells, value }, i) => (
                    <tr key={i} className="border-t border-zinc-800">
                      {cells.map((text, index) => (
                        <td
                          key={index}
                          className="min-w-20 p-1 align-top wrap-anywhere whitespace-pre-wrap"
                        >
                          <bdi>{text}</bdi>
                          {index === 1 && value !== null && (
                            <div
                              aria-hidden="true"
                              className="mt-1 h-2 rounded-sm bg-zinc-800"
                            >
                              <div
                                data-result-bar=""
                                className="h-full rounded-sm bg-amber-400"
                                style={{
                                  width:
                                    (result.maximum
                                      ? 100 * (value / result.maximum)
                                      : 0) + "%",
                                }}
                              />
                            </div>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </figure>
        )
      )}
    </section>
  );
}
