import { useState, useMemo } from "react";
import { formatCopyResult, type CommandItem } from "@shittyui/core";
import { outputReferences } from "@shittyui/core";
const style =
  "min-h-10 rounded border border-zinc-700 px-2 text-sm active:bg-zinc-800";
export function ResultActions({
  item,
  copy,
  copied,
  share,
}: {
  item: CommandItem;
  copy: ((key: string, text: string) => void) | undefined;
  copied: string | null;
  share: ((text: string) => Promise<void>) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState("1");
  const [through, setThrough] = useState("");
  const [note, setNote] = useState("");
  const references = useMemo(
    () => (open && copy ? outputReferences(item.output) : []),
    [item.output, open, copy],
  );
  const index = Number(selected) - 1;
  const end = through === "" ? index : Number(through) - 1;
  const valid =
    Number.isInteger(index) &&
    Number.isInteger(end) &&
    index >= 0 &&
    end >= index &&
    end < item.output.length;
  const lines = useMemo(
    () => (valid ? item.output.slice(index, end + 1).join("\n") : null),
    [valid, item.output, index, end],
  );
  if (!share && (!copy || !item.output.length)) return null;
  const lineKey = "line-" + item.id + "-" + index + "-" + end;
  return (
    <>
      <button
        type="button"
        className="min-h-8 rounded border border-zinc-700 px-2 py-1 text-xs text-zinc-300"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open
          ? "Close details"
          : share && copy
            ? "Lines & sharing"
            : share
              ? "Sharing"
              : "Lines & links"}
      </button>
      {open && (
        <section
          aria-label="Result details"
          className="grid w-full min-w-0 gap-2 py-2 text-sm text-zinc-300"
        >
          {copy && item.output.length > 0 && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <label>
                  Line{" "}
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={item.output.length}
                    value={selected}
                    className="w-20 rounded bg-zinc-800 p-2"
                    onChange={(event) => setSelected(event.target.value)}
                  />
                </label>
                <label>
                  Through{" "}
                  <input
                    type="number"
                    aria-label="Through line"
                    inputMode="numeric"
                    min={Math.max(1, index + 1)}
                    max={item.output.length}
                    value={through}
                    placeholder={selected}
                    className="w-20 rounded bg-zinc-800 p-2"
                    onChange={(event) => setThrough(event.target.value)}
                  />
                </label>
                <span>of {item.output.length}</span>
                <button
                  type="button"
                  className={style}
                  disabled={!valid}
                  onClick={() => {
                    if (lines !== null) copy(lineKey, lines);
                  }}
                >
                  {copied === lineKey
                    ? "Copied"
                    : end > index
                      ? "Copy lines"
                      : "Copy line"}
                </button>
              </div>
              <pre className="max-h-24 overflow-auto bg-zinc-900 p-2 text-xs">
                {lines ?? "Choose a line in range"}
              </pre>
            </>
          )}
          {copy && references.length > 0 && (
            <div className="grid min-w-0 gap-1">
              <h3>Copy link or path</h3>
              {references.map((value, i) => {
                const key = "reference-" + item.id + "-" + i;
                return (
                  <button
                    type="button"
                    className={style + " truncate text-left font-mono"}
                    key={value}
                    onClick={() => copy(key, value)}
                  >
                    {copied === key ? "Copied" : value}
                  </button>
                );
              })}
            </div>
          )}
          {share && (
            <>
              <p>
                Sharing includes the command and output. Check for private
                details first.
              </p>
              <button
                type="button"
                className={style}
                onClick={() => {
                  setNote("");
                  void share(formatCopyResult(item.command, item.output)).catch(
                    (reason) => setNote(String(reason)),
                  );
                }}
              >
                Share result
              </button>
              {note && <p role="alert">{note}</p>}
            </>
          )}
        </section>
      )}
    </>
  );
}
