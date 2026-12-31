import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";

import type { TerminalTheme } from "./appearance";
import { copyTextToClipboard } from "./clipboard";
import { measureGridMetrics, paintGrid } from "./gridRenderer";
import type { Snapshot } from "./snapshot";
import { TERMINAL_FONT_FAMILY, TERMINAL_FONT_SIZE } from "./terminalFont";
import {
  cellAt,
  cellRange,
  selectedText,
  type CellRange,
} from "./selectionCells";

interface TerminalSelectionProps {
  snapshot: Snapshot;
  cellWidth: number;
  cellHeight: number;
  theme: TerminalTheme;
  onClose: (copied: boolean) => void;
}

// Paint the frozen viewport once. Fit it inside the available space even if
// rotation or dismissing the keyboard changes the size of the live terminal.
function FrozenGrid({
  snapshot,
  cellWidth,
  cellHeight,
  theme,
}: Omit<TerminalSelectionProps, "onClose">) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const metrics = measureGridMetrics(
      context,
      TERMINAL_FONT_SIZE,
      TERMINAL_FONT_FAMILY,
    );
    const width = snapshot.cols * cellWidth;
    const height = snapshot.rows * cellHeight;
    canvas.style.width = `min(${width}px, 100cqw, ${(100 * width) / height}cqh)`;
    // A previous frame can still have the old row and column counts after
    // a resize. Allocate pixels for the fitted grid, even while the next
    // frame is in flight.
    const displayedWidth =
      canvas.getBoundingClientRect().width || window.innerWidth;
    const ratio =
      (window.devicePixelRatio || 1) *
      Math.min(1, displayedWidth / width, window.innerHeight / height);
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    context.setTransform(
      canvas.width / (snapshot.cols * metrics.cellWidth),
      0,
      0,
      canvas.height / (snapshot.rows * metrics.cellHeight),
      0,
      0,
    );
    paintGrid(context, snapshot, metrics, true, 0, theme);
  }, [snapshot, theme, cellWidth, cellHeight]);
  return <canvas ref={ref} aria-label="Frozen terminal grid" role="img" />;
}

function Highlight({
  snapshot: { rows, cols },
  range: { start, end },
}: {
  snapshot: Snapshot;
  range: CellRange;
}) {
  const first = Math.floor(start / cols);
  const last = Math.floor(end / cols);
  return Array.from({ length: last - first + 1 }, (_, offset) => {
    const row = first + offset;
    const left = row === first ? start % cols : 0;
    const right = row === last ? (end % cols) + 1 : cols;
    return (
      <div
        key={row}
        aria-hidden="true"
        className="pointer-events-none absolute bg-white mix-blend-difference"
        style={{
          left: `${(100 * left) / cols}%`,
          top: `${(100 * row) / rows}%`,
          width: `${(100 * (right - left)) / cols}%`,
          height: `${100 / rows}%`,
        }}
      />
    );
  });
}

export function TerminalSelection({
  snapshot,
  cellWidth,
  cellHeight,
  theme,
  onClose,
}: TerminalSelectionProps) {
  const screen = useRef<HTMLElement>(null);
  const [range, setRange] = useState<CellRange | null>(null);
  const [anchor, setAnchor] = useState<number | null>(null);
  const drag = useRef<{
    id: number;
    start: number;
    previous: CellRange | null;
  } | null>(null);
  const [copying, setCopying] = useState(false);
  const [failed, setFailed] = useState(false);
  const text = useMemo(
    () => (range ? selectedText(snapshot, range) : ""),
    [snapshot, range],
  );

  const point = (event: PointerEvent<HTMLDivElement>) =>
    cellAt(
      snapshot,
      event.currentTarget.getBoundingClientRect(),
      event.clientX,
      event.clientY,
    );

  const update = (event: PointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    const end = point(event);
    setRange(cellRange(snapshot, active.start, end));
    if (event.type === "pointerup") {
      setAnchor(anchor === null && active.start === end ? end : null);
      drag.current = null;
    }
  };

  const cancel = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    setRange(drag.current.previous);
    drag.current = null;
  };

  const selectAll = () => {
    if (copying || drag.current) return;
    setRange({ start: 0, end: snapshot.cols * snapshot.rows - 1 });
    setAnchor(null);
    setFailed(false);
  };

  const copy = async () => {
    if (!text || copying || drag.current) return;
    setCopying(true);
    try {
      await copyTextToClipboard(text);
      // Back or Cancel may already have returned to a newer selection.
      if (screen.current) onClose(true);
    } catch {
      setFailed(true);
      setCopying(false);
    }
  };
  const button =
    "min-h-11 rounded border border-zinc-700 px-3 text-sm active:bg-zinc-800 disabled:opacity-50";
  return (
    <main
      ref={screen}
      aria-label="Select terminal text"
      className="fixed inset-0 flex touch-none flex-col gap-2 bg-zinc-950 p-2 text-zinc-100 select-none"
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose(false);
        else if (
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === "a"
        )
          selectAll();
        else if (
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === "c"
        )
          void copy();
        else return;
        event.preventDefault();
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          className={button}
          autoFocus
          onClick={() => onClose(false)}
        >
          Cancel
        </button>
        <button
          type="button"
          className={button}
          onClick={selectAll}
          disabled={copying}
        >
          Select all
        </button>
        <button
          type="button"
          className={`${button} border-amber-500 text-amber-400`}
          disabled={!text || copying}
          onTouchEnd={(event) => {
            // WebView can omit the click after a drag or rotation. Handle
            // the trusted touch directly and suppress its follow-up click.
            event.preventDefault();
            const point = event.changedTouches[0];
            if (
              !point ||
              event.touches.length ||
              event.changedTouches.length !== 1
            )
              return;
            const { left, right, top, bottom } =
              event.currentTarget.getBoundingClientRect();
            if (
              point.clientX >= left &&
              point.clientX < right &&
              point.clientY >= top &&
              point.clientY < bottom
            )
              void copy();
          }}
          onClick={() => void copy()}
        >
          Copy
        </button>
      </div>
      <p role="status" className="truncate text-center text-sm text-zinc-300">
        {failed
          ? "Copy failed. Try again."
          : anchor !== null
            ? "Tap the other end of the selection."
            : range
              ? text || "No visible text selected."
              : "Drag across text or tap both ends."}
      </p>
      <div className="[container-type:size] min-h-0 flex-1">
        <div
          className="relative mx-auto w-fit cursor-text touch-none"
          onContextMenu={(event) => event.preventDefault()}
          onPointerDown={(event) => {
            event.preventDefault();
            if (drag.current || event.button !== 0 || copying) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            const end = point(event);
            const start = anchor ?? end;
            drag.current = { id: event.pointerId, start, previous: range };
            setRange(cellRange(snapshot, start, end));
            setFailed(false);
          }}
          onPointerMove={update}
          onPointerUp={update}
          onPointerCancel={cancel}
          onLostPointerCapture={cancel}
        >
          <FrozenGrid
            snapshot={snapshot}
            cellWidth={cellWidth}
            cellHeight={cellHeight}
            theme={theme}
          />
          {range && <Highlight snapshot={snapshot} range={range} />}
        </div>
      </div>
    </main>
  );
}
