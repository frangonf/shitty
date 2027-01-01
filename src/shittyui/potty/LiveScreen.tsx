import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { density, watchDensity } from "../../terminal/density";
import { TerminalGrid } from "../../terminal/LiveVtSurface";
import type { ShittyUiHandle } from "@shittyui/react";
import {
  createGraphicsRenderer,
  keyEvent,
  type GraphicsRenderer,
  type Snapshot,
  type Listener,
  type TerminalInput,
} from "@potty/session";
import type { LiveJob } from "./liveJob";
import { projectScreen } from "./screen";

type Key = Extract<TerminalInput, { type: "key" }>;
type MouseRequest = Extract<TerminalInput, { type: "mouse" }>;

const fontSize = 13;
const cellHeight = 18;

type Pitch = { width: number; height: number };
const pitch = (n: number) =>
  Math.max(1, Math.min(256, Math.round(n * density())));

function ImagePlanes({ snapshot, cell }: { snapshot: Snapshot; cell: Pitch }) {
  const below = useRef<HTMLCanvasElement>(null);
  const above = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<GraphicsRenderer | null>(null);
  const width = snapshot.cols * cell.width,
    height = snapshot.rows * cell.height;
  // Bound both transparent backing stores even on dense mobile displays.
  const scale = Math.min(
    1,
    8192 / width,
    8192 / height,
    Math.sqrt(4_194_304 / (width * height)),
  );
  const dimensions = {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  };
  useLayoutEffect(() => {
    let view: GraphicsRenderer;
    try {
      view = createGraphicsRenderer(below.current!, above.current!);
    } catch {
      // The browser can run out of canvas memory. Keep the text screen usable.
      return;
    }
    renderer.current = view;
    return () => {
      renderer.current = null;
      view.dispose();
    };
  }, []);
  useLayoutEffect(() => {
    renderer.current?.render(snapshot, "#e1e7ef");
  }, [snapshot, cell]);
  return (
    <>
      <canvas
        aria-hidden="true"
        data-image-plane="below"
        ref={below}
        {...dimensions}
      />
      <canvas
        aria-hidden="true"
        data-image-plane="above"
        ref={above}
        {...dimensions}
      />
    </>
  );
}

/** Leave ordinary selection and scrolling alone unless the VT requests mouse reports. */
function useTerminalMouse(
  job: LiveJob,
  frame: ReturnType<typeof projectScreen> | null,
  cell: Pitch,
  keys: RefObject<HTMLTextAreaElement | null>,
) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef({ frame, cell });
  useLayoutEffect(() => {
    latest.current = { frame, cell };
  }, [frame, cell]);
  const enabled = !!frame?.mouseTracking;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let drag: { id: number; button: MouseRequest["button"] } | null = null;
    const send = (
      e: MouseEvent,
      action: MouseRequest["action"],
      button: MouseRequest["button"],
    ) => {
      const bounds = el.getBoundingClientRect();
      const { frame, cell } = latest.current;
      if (!frame?.mouseTracking || !bounds.width || !bounds.height) return;
      const coordinate = (offset: number, pixels: number, cells: number) =>
        Math.min(cells - 1, Math.max(0, Math.floor((offset * cells) / pixels)));
      const pixelX = coordinate(
        e.clientX - bounds.left,
        bounds.width,
        frame.cols * cell.width,
      );
      const pixelY = coordinate(
        e.clientY - bounds.top,
        bounds.height,
        frame.rows.length * cell.height,
      );
      return job.send({
        type: "mouse",
        action,
        button,
        x: Math.floor(pixelX / cell.width),
        y: Math.floor(pixelY / cell.height),
        pixelX,
        pixelY,
        mods: (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.altKey ? 4 : 0),
      });
    };
    const events = new AbortController();
    const options = { signal: events.signal };
    el.addEventListener(
      "pointerdown",
      (e) => {
        const button = (["left", "middle", "right"] as const)[e.button];
        if (!button || e.shiftKey || drag) return;
        e.preventDefault();
        keys.current?.focus({ preventScroll: true });
        if (!send(e, "press", button)) return;
        drag = { id: e.pointerId, button };
        el.setPointerCapture(e.pointerId);
      },
      options,
    );
    el.addEventListener(
      "pointermove",
      (e) => {
        if (!e.shiftKey && (!drag || drag.id === e.pointerId))
          send(e, "motion", drag?.button ?? "none");
      },
      options,
    );
    const release = (e: PointerEvent) => {
      if (drag?.id !== e.pointerId) return;
      send(e, "release", drag.button);
      drag = null;
    };
    el.addEventListener("pointerup", release, options);
    el.addEventListener("pointercancel", release, options);
    el.addEventListener(
      "contextmenu",
      (e) => {
        if (!e.shiftKey) e.preventDefault();
      },
      options,
    );
    el.addEventListener(
      "wheel",
      (e) => {
        if (!e.deltaY || e.shiftKey || e.ctrlKey) return;
        e.preventDefault();
        send(e, "press", e.deltaY < 0 ? "up" : "down");
      },
      { ...options, passive: false },
    );
    return () => events.abort();
  }, [enabled, job, keys]);
  return ref;
}

export function LiveScreen({
  job,
  onEvent,
  reader,
  wide,
  viewer,
  keys,
}: {
  job: LiveJob;
  onEvent: Listener;
  reader: RefObject<HTMLDivElement | null>;
  viewer: RefObject<ShittyUiHandle | null>;
  wide: boolean;
  keys: RefObject<HTMLTextAreaElement | null>;
}) {
  const [screen, setScreen] = useState<
    (ReturnType<typeof projectScreen> & { image: Snapshot | null }) | null
  >(null);
  useLayoutEffect(
    () =>
      job.terminal.subscribe((event) => {
        if (event.type === "snapshot")
          setScreen({
            ...projectScreen(event.snapshot, event.sequence),
            image: event.snapshot.graphics ? event.snapshot : null,
          });
        else onEvent(event);
      }),
    [job, onEvent],
  );
  const [cell, setCell] = useState<Pitch>({ width: 8, height: cellHeight });
  const mouse = useTerminalMouse(job, screen, cell, keys);
  const probe = useRef<HTMLSpanElement>(null);
  const [cellWidth, setWidth] = useState(8);
  useLayoutEffect(() => {
    const el = reader.current!;
    let size:
      (Pitch & { cols: number; rows: number; visible: boolean }) | undefined;
    const resize = () => {
      const width = probe.current!.getBoundingClientRect().width / 10;
      if (!width || !el.clientWidth || !el.clientHeight) return;
      setWidth(width);
      const cols = Math.min(
        240,
        Math.max(wide ? 80 : 20, Math.floor((el.clientWidth - 24) / width)),
      );
      const rows = Math.min(
        100,
        Math.max(4, Math.floor((el.clientHeight - 45) / cellHeight)),
      );
      const grid = {
        width: pitch(width),
        height: pitch(cellHeight),
        cols,
        rows,
        visible: !document.hidden,
      };
      if (
        cols === size?.cols &&
        rows === size.rows &&
        size.width === grid.width &&
        size.height === grid.height &&
        size.visible === grid.visible
      )
        return;
      if (
        job.send({
          type: "resize",
          cols,
          rows,
          cellWidth: grid.width,
          cellHeight: grid.height,
          visible: grid.visible,
          foreground: "#e1e7ef",
          background: "#0d141b",
        })
      ) {
        size = grid;
        setCell({ width: grid.width, height: grid.height });
      }
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    observer.observe(probe.current!);
    // Runs once now, then on window resizes and display scale changes.
    const unwatch = watchDensity(resize);
    document.addEventListener("visibilitychange", resize);
    return () => {
      observer.disconnect();
      unwatch();
      document.removeEventListener("visibilitychange", resize);
    };
  }, [job, reader, wide]);
  const rows = screen?.rows.length;
  const cols = screen?.cols;
  useLayoutEffect(() => {
    // Reveal the first real screen after the pending card has expanded.
    if (rows && cols && keys.current === document.activeElement)
      viewer.current?.revealLive();
  }, [rows, cols, keys, viewer]);
  return (
    <div
      className="terminal-font live-grid"
      style={{ fontSize }}
      onClick={() => keys.current?.focus({ preventScroll: true })}
    >
      <span aria-hidden="true" ref={probe}>
        0000000000
      </span>
      {screen ? (
        <div
          ref={mouse}
          className={screen.image ? "image-grid" : undefined}
          style={{
            width: "max-content",
            touchAction: screen.mouseTracking ? "none" : "auto",
          }}
        >
          {screen.image && <ImagePlanes snapshot={screen.image} cell={cell} />}
          <TerminalGrid
            model={screen}
            cellWidth={cellWidth}
            cellHeight={cellHeight}
            fontSize={fontSize}
          />
        </div>
      ) : (
        <p>Starting terminal…</p>
      )}
    </div>
  );
}

const controls = [
  ["q", "KeyQ", "q"],
  ["Ctrl+C", "KeyC"],
  ["Esc", "Escape"],
  ["←", "ArrowLeft"],
  ["↑", "ArrowUp"],
  ["↓", "ArrowDown"],
  ["→", "ArrowRight"],
  ["Enter", "Enter"],
] as const;

export function LiveKeys({
  job,
  classic,
  keys,
}: {
  job: LiveJob;
  classic: boolean;
  keys: RefObject<HTMLTextAreaElement | null>;
}) {
  const pressed = useRef(new Map<string, Key>());
  const composing = useRef<string | undefined>(undefined);
  function clearInput() {
    pressed.current.clear();
    composing.current = undefined;
  }
  // No key-up arrives after focus moves, so release held keys, newest first.
  function releaseInput(job: LiveJob) {
    const held = [...pressed.current.values()].reverse();
    clearInput();
    for (const key of held) job.send({ ...key, action: "release" });
  }
  useLayoutEffect(() => {
    clearInput();
    const release = () => releaseInput(job);
    window.addEventListener("blur", release);
    return () => window.removeEventListener("blur", release);
  }, [job, classic]);
  const [confirmEnd, setConfirmEnd] = useState(false);
  function commit(input: HTMLTextAreaElement) {
    const text = input.value;
    input.value = "";
    if (text) job.send({ type: "input", text });
  }
  return (
    <div className="live-keys">
      <div role="toolbar" aria-label="Terminal controls">
        {controls.map(([label, code, text]) => {
          const action = {
            type: "key" as const,
            code,
            mods: label === "Ctrl+C" ? 2 : 0,
            ...(text ? { text } : {}),
          };
          return (
            <button
              key={code}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (label === "Ctrl+C") job.interrupt();
                else if (job.send({ ...action, action: "press" }))
                  job.send({ ...action, action: "release" });
              }}
            >
              {label}
            </button>
          );
        })}
      </div>
      <div className="key-entry">
        {!classic && (
          <textarea
            autoFocus
            ref={keys}
            rows={1}
            aria-label="Live terminal input"
            placeholder="Send keys to program"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            onFocus={() => job.send({ type: "focus", focused: true })}
            onBlur={(e) => {
              releaseInput(job);
              e.currentTarget.value = "";
              job.send({ type: "focus", focused: false });
            }}
            onKeyDown={(e) => {
              if (
                e.shiftKey &&
                ((e.ctrlKey && e.code === "KeyV") || e.key === "Insert")
              )
                return;
              const key = keyEvent(e.nativeEvent);
              if (!key) return;
              e.preventDefault();
              if (e.repeat && !pressed.current.has(key.code)) return;
              if (job.send(key)) pressed.current.set(key.code, key);
            }}
            onKeyUp={(e) => {
              const key = pressed.current.get(e.code || e.key);
              if (!key) return;
              pressed.current.delete(key.code);
              job.send({ ...key, action: "release" });
            }}
            onCompositionStart={() => {
              composing.current = job.terminal.commandId;
            }}
            onCompositionEnd={(e) => {
              if (
                composing.current &&
                composing.current === job.terminal.commandId
              )
                commit(e.currentTarget);
              else e.currentTarget.value = "";
              composing.current = undefined;
            }}
            onInput={(e) => {
              if (!e.nativeEvent.isComposing && !composing.current)
                commit(e.currentTarget);
            }}
            onPaste={(e) => {
              e.preventDefault();
              const text = e.clipboardData.getData("text/plain");
              if (text) job.send({ type: "paste", text });
            }}
          />
        )}
        <button
          type="button"
          title="Stop the guest and discard all files"
          aria-expanded={confirmEnd}
          onClick={() => setConfirmEnd(!confirmEnd)}
        >
          End shell
        </button>
      </div>
      {confirmEnd && (
        <div
          className="confirm-end"
          role="group"
          aria-label="End shell confirmation"
        >
          <span>Stop this guest and discard all files?</span>
          <button
            type="button"
            onClick={() => {
              setConfirmEnd(false);
              keys.current?.focus();
            }}
          >
            Cancel
          </button>
          <button type="button" onClick={() => job.stop()}>
            End now
          </button>
        </div>
      )}
    </div>
  );
}
