import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CommandItem } from "@shittyui/core";
import { readPageMark, showPage } from "./pageLayout.js";

const control =
  "min-h-11 min-w-11 rounded border border-current px-2 text-sm font-medium aria-disabled:opacity-40";

/** Completed logical output only. Each CSS column occupies one viewport. */
export function PaperReader({
  item,
  presented,
  onClose,
}: {
  item: CommandItem;
  presented: boolean;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const anchor = useRef({ line: 0, fraction: 0 });
  const [size, setSize] = useState(16);
  const [page, setPage] = useState({ index: 0, count: 1, width: 0, height: 0 });
  const rows = useMemo(
    () =>
      item.output.map((line, index) => (
        <div key={index} data-paper-line={index}>
          {line || "\u00a0"}
        </div>
      )),
    [item.output],
  );

  useLayoutEffect(() => {
    if (presented) dialog.current?.focus({ preventScroll: true });
  }, [presented]);

  useLayoutEffect(() => {
    const node = pane.current;
    if (!node || !presented) return;
    const layout = () => setPage(showPage(node, anchor.current));
    layout();
    const observer = new ResizeObserver(layout);
    observer.observe(node);
    document.fonts?.addEventListener("loadingdone", layout);
    return () => {
      document.fonts?.removeEventListener("loadingdone", layout);
      observer.disconnect();
    };
  }, [presented, rows, size]);

  function turn(index: number) {
    const node = pane.current;
    if (!node || !presented) return;
    const next = showPage(node, index);
    anchor.current = readPageMark(node, next.index);
    setPage(next);
  }
  return (
    <section
      ref={dialog}
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      aria-label="Paged result"
      data-paper-page={[
        item.id,
        page.index,
        page.count,
        page.width,
        page.height,
        size,
      ].join("-")}
      className="absolute inset-0 z-10 flex min-h-0 flex-col gap-2 bg-white p-3 text-black outline-none"
      onKeyDown={(event) => {
        if (
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          (event.shiftKey && event.key !== "Tab")
        )
          return;
        switch (event.key) {
          case "Tab": {
            const buttons = event.currentTarget.querySelectorAll("button");
            const first = buttons[0]!;
            const last = buttons[buttons.length - 1]!;
            if (
              event.shiftKey &&
              (event.target === first || event.target === event.currentTarget)
            )
              last.focus();
            else if (!event.shiftKey && event.target === last) first.focus();
            else return;
            break;
          }
          case "Escape":
            onClose();
            break;
          case "PageUp":
          case "ArrowLeft":
            turn(page.index - 1);
            break;
          case "PageDown":
          case "ArrowRight":
            turn(page.index + 1);
            break;
          case "Home":
            turn(0);
            break;
          case "End":
            turn(page.count - 1);
            break;
          default:
            return;
        }
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <header className="flex items-center justify-between gap-2 border-b border-black pb-2">
        <h2 className="min-w-0 flex-1 truncate font-mono text-sm font-semibold">
          {item.command || "Output"}
        </h2>
        <button
          type="button"
          className={control}
          aria-label="Decrease reading size"
          aria-disabled={size <= 14}
          onClick={() => setSize(Math.max(14, size - 2))}
        >
          A−
        </button>
        <button
          type="button"
          className={control}
          aria-label="Increase reading size"
          aria-disabled={size >= 24}
          onClick={() => setSize(Math.min(24, size + 2))}
        >
          A+
        </button>
        <button type="button" className={control} onClick={onClose}>
          Close
        </button>
      </header>
      {item.outputTruncated && (
        <p className="text-sm font-bold">Output truncated</p>
      )}
      <div
        ref={pane}
        role="document"
        aria-label="Paged output"
        dir="ltr"
        className="terminal-font min-h-0 flex-1 overflow-hidden wrap-anywhere whitespace-pre-wrap"
        style={{
          fontSize: size,
          lineHeight: 1.5,
          columnCount: 1,
          columnGap: 0,
          columnFill: "auto",
          orphans: 1,
          widows: 1,
          scrollBehavior: "auto",
        }}
      >
        {rows}
      </div>
      <footer className="flex items-center justify-between gap-2 border-t border-black pt-2">
        <button
          type="button"
          className={control}
          aria-label="Previous page"
          aria-disabled={page.index === 0}
          onClick={() => turn(page.index - 1)}
        >
          Previous
        </button>
        <span role="status" className="text-center text-sm tabular-nums">
          {page.index + 1} / {page.count}
        </span>
        <button
          type="button"
          className={control}
          aria-label="Next page"
          aria-disabled={page.index === page.count - 1}
          onClick={() => turn(page.index + 1)}
        >
          Next
        </button>
      </footer>
    </section>
  );
}
