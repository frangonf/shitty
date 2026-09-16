import {
  useEffect,
  useMemo,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";

import { getRendererFlag } from "./rendererFlags";
import {
  fitGrid,
  measureGridMetrics,
  paintGrid,
  type GridSize,
} from "./gridRenderer";
import type { Snapshot } from "./snapshot";
import {
  cursorRevealScrollTop,
  terminalCursorAnchor,
  type TerminalInputAnchor,
} from "./terminalFocus";
import {
  beginTerminalGesture,
  finishTerminalGesture,
  updateTerminalGesture,
  type TerminalGesture,
} from "./terminalGesture";
import {
  pointerMouseButton,
  type KeyModifiers,
  type MouseInput,
} from "./terminalInput";

interface TerminalViewProps {
  snapshot: Snapshot | null;
  onGridSize?: (
    size: GridSize & { cellWidth: number; cellHeight: number },
  ) => void;
  onFocusInput?: (anchor: TerminalInputAnchor) => void;
  onMouse?: (input: MouseInput) => void;
  onScroll?: (deltaRows: number) => void;
}

const FONT_FAMILY =
  '"JetBrains Mono", "Noto Sans Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
const FONT_SIZE = 16;

export function TerminalView({
  snapshot,
  onGridSize,
  onFocusInput,
  onMouse,
  onScroll,
}: TerminalViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const snapshotRef = useRef(snapshot);
  const lastGrid = useRef("");
  const pendingMotion = useRef<MouseInput | null>(null);
  const motionFrame = useRef(0);
  const cellWidth = useRef(FONT_SIZE * 0.6);
  const cellHeight = useRef(FONT_SIZE * 1.2);
  const touchGesture = useRef<TerminalGesture | null>(null);
  const touchTracksMouse = useRef(false);
  const wheelRemainder = useRef(0);
  const debugPaint = useMemo(() => getRendererFlag("debugPaint"), []);

  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas || !onGridSize) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const metrics = measureGridMetrics(context, FONT_SIZE, FONT_FAMILY);
    cellWidth.current = metrics.cellWidth;
    cellHeight.current = metrics.cellHeight;
    const style = getComputedStyle(container);
    const horizontalPadding =
      Number.parseFloat(style.paddingLeft) +
      Number.parseFloat(style.paddingRight);
    const verticalPadding =
      Number.parseFloat(style.paddingTop) +
      Number.parseFloat(style.paddingBottom);
    let animationFrame = 0;
    const publish = (): void => {
      cancelAnimationFrame(animationFrame);
      animationFrame = requestAnimationFrame(() => {
        const size = fitGrid(
          Math.max(0, container.clientWidth - horizontalPadding),
          Math.max(0, container.clientHeight - verticalPadding),
          metrics,
        );
        const key = `${size.cols}x${size.rows}:${metrics.cellWidth}x${metrics.cellHeight}`;
        if (key === lastGrid.current) return;
        lastGrid.current = key;
        onGridSize({
          ...size,
          cellWidth: metrics.cellWidth,
          cellHeight: metrics.cellHeight,
        });
        revealTerminalCursor(
          container,
          canvas,
          snapshotRef.current,
          metrics.cellHeight,
        );
      });
    };
    const observer = new ResizeObserver(publish);
    observer.observe(container);
    publish();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(animationFrame);
    };
  }, [onGridSize]);

  useEffect(
    () => () => {
      cancelAnimationFrame(motionFrame.current);
    },
    [],
  );

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let frame = 0;
    const reveal = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        revealTerminalCursor(
          containerRef.current,
          canvasRef.current,
          snapshotRef.current,
          cellHeight.current,
        );
      });
    };
    viewport.addEventListener("resize", reveal);
    viewport.addEventListener("scroll", reveal);
    return () => {
      viewport.removeEventListener("resize", reveal);
      viewport.removeEventListener("scroll", reveal);
      cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !snapshot) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const dpr = window.devicePixelRatio || 1;
    const metrics = measureGridMetrics(context, FONT_SIZE, FONT_FAMILY);
    cellWidth.current = metrics.cellWidth;
    cellHeight.current = metrics.cellHeight;
    const width = snapshot.cols * metrics.cellWidth;
    const height = snapshot.rows * metrics.cellHeight;
    const backingWidth = Math.round(width * dpr);
    const backingHeight = Math.round(height * dpr);
    const resized =
      canvas.width !== backingWidth || canvas.height !== backingHeight;
    if (resized) {
      canvas.width = backingWidth;
      canvas.height = backingHeight;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    const started = performance.now();
    paintGrid(context, snapshot, metrics, resized);
    revealTerminalCursor(
      containerRef.current,
      canvas,
      snapshot,
      metrics.cellHeight,
    );
    if (debugPaint) {
      console.debug(
        `[shitty] painted ${snapshot.cols}x${snapshot.rows} in ${(
          performance.now() - started
        ).toFixed(1)}ms`,
      );
    }
  }, [snapshot, debugPaint]);

  const mouseInput = (
    event: ReactPointerEvent<HTMLCanvasElement>,
    action: MouseInput["action"],
  ): MouseInput => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      action,
      button: pointerMouseButton(event.pointerType, event.button, action),
      x: Math.max(0, event.clientX - bounds.left),
      y: Math.max(0, event.clientY - bounds.top),
      modifiers: eventModifiers(event),
      anyButtonPressed: event.buttons !== 0,
    };
  };

  const sendMotion = (input: MouseInput): void => {
    pendingMotion.current = input;
    if (motionFrame.current !== 0) return;
    motionFrame.current = requestAnimationFrame(() => {
      motionFrame.current = 0;
      const latest = pendingMotion.current;
      pendingMotion.current = null;
      if (latest) onMouse?.(latest);
    });
  };

  const onWheel = (event: ReactWheelEvent<HTMLCanvasElement>): void => {
    if (!snapshot || event.deltaY === 0) return;
    if (snapshot.mouseTracking && onMouse) {
      event.preventDefault();
      const bounds = event.currentTarget.getBoundingClientRect();
      onMouse({
        action: "press",
        button: event.deltaY < 0 ? "four" : "five",
        x: Math.max(0, event.clientX - bounds.left),
        y: Math.max(0, event.clientY - bounds.top),
        modifiers: eventModifiers(event),
        anyButtonPressed: false,
      });
      return;
    }
    if (!onScroll) return;
    event.preventDefault();
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? cellHeight.current
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? snapshot.rows * cellHeight.current
          : 1;
    const pixels = event.deltaY * unit + wheelRemainder.current;
    const rows = Math.trunc(pixels / cellHeight.current);
    wheelRemainder.current = pixels - rows * cellHeight.current;
    if (rows !== 0) onScroll(rows);
  };

  const updateTouch = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ): TerminalGesture | null => {
    const gesture = touchGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return null;
    const update = updateTerminalGesture(
      gesture,
      event.clientX,
      event.clientY,
      cellHeight.current,
    );
    touchGesture.current = update.gesture;
    if (!touchTracksMouse.current && update.deltaRows !== 0) {
      onScroll?.(update.deltaRows);
    }
    return update.gesture;
  };

  const focusInput = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (!onFocusInput) return;
    const anchor = snapshot?.cursorVisible
      ? terminalCursorAnchor(
          event.currentTarget.getBoundingClientRect(),
          { x: snapshot.cursorX, y: snapshot.cursorY },
          {
            cellWidth: cellWidth.current,
            cellHeight: cellHeight.current,
          },
        )
      : { x: event.clientX, y: event.clientY };
    onFocusInput(anchor);
  };

  return (
    <div
      ref={containerRef}
      className="min-h-0 flex-1 overflow-hidden bg-[#0a0a0a] p-2"
    >
      <canvas
        ref={canvasRef}
        className={`max-w-none touch-none ${snapshot ? "" : "hidden"}`}
        role="img"
        aria-label={
          snapshot
            ? `Terminal grid ${snapshot.cols} by ${snapshot.rows}`
            : "Terminal grid"
        }
        onPointerDown={(event) => {
          if (event.pointerType === "touch") {
            event.preventDefault();
            touchGesture.current = beginTerminalGesture(
              event.pointerId,
              event.clientX,
              event.clientY,
            );
            touchTracksMouse.current = snapshot?.mouseTracking === true;
            event.currentTarget.setPointerCapture(event.pointerId);
            if (touchTracksMouse.current && onMouse) {
              onMouse(mouseInput(event, "press"));
            }
            return;
          }
          focusInput(event);
          if (!snapshot?.mouseTracking || !onMouse) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          onMouse(mouseInput(event, "press"));
        }}
        onPointerUp={(event) => {
          if (event.pointerType === "touch") {
            event.preventDefault();
            const gesture = updateTouch(event);
            if (touchTracksMouse.current && onMouse) {
              onMouse(mouseInput(event, "release"));
            }
            if (gesture && finishTerminalGesture(gesture) === "tap") {
              focusInput(event);
            }
            touchGesture.current = null;
            touchTracksMouse.current = false;
          } else if (snapshot?.mouseTracking && onMouse) {
            event.preventDefault();
            onMouse(mouseInput(event, "release"));
          }
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onPointerMove={(event) => {
          if (event.pointerType === "touch") {
            event.preventDefault();
            updateTouch(event);
            if (touchTracksMouse.current && onMouse) {
              sendMotion(mouseInput(event, "motion"));
            }
            return;
          }
          if (!snapshot?.mouseTracking || !onMouse) return;
          sendMotion(mouseInput(event, "motion"));
        }}
        onPointerCancel={(event) => {
          if (
            event.pointerType === "touch" &&
            touchTracksMouse.current &&
            onMouse
          ) {
            onMouse(mouseInput(event, "release"));
          }
          touchGesture.current = null;
          touchTracksMouse.current = false;
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onWheel={onWheel}
        onContextMenu={(event) => {
          if (snapshot?.mouseTracking) event.preventDefault();
        }}
      />
      {!snapshot && (
        <p className="flex h-full items-center justify-center text-sm text-zinc-500">
          waiting for terminal output…
        </p>
      )}
    </div>
  );
}

function revealTerminalCursor(
  container: HTMLDivElement | null,
  canvas: HTMLCanvasElement | null,
  snapshot: Snapshot | null,
  cellHeight: number,
): void {
  if (!container || !canvas || !snapshot?.cursorVisible) return;
  const containerBounds = container.getBoundingClientRect();
  const canvasBounds = canvas.getBoundingClientRect();
  const visualViewport = window.visualViewport;
  const visibleTop = visualViewport
    ? Math.max(containerBounds.top, visualViewport.offsetTop)
    : containerBounds.top;
  const visibleBottom = visualViewport
    ? Math.min(
        containerBounds.bottom,
        visualViewport.offsetTop + visualViewport.height,
      )
    : containerBounds.bottom;
  const viewportHeight = Math.max(0, visibleBottom - visibleTop);
  const viewportInsetTop = Math.max(0, visibleTop - containerBounds.top);
  const cursorTop =
    container.scrollTop +
    canvasBounds.top -
    containerBounds.top +
    snapshot.cursorY * cellHeight;
  const visibleScrollTop = container.scrollTop + viewportInsetTop;
  const nextVisibleScrollTop = cursorRevealScrollTop({
    scrollTop: visibleScrollTop,
    viewportHeight,
    cursorTop,
    cursorHeight: cellHeight,
  });
  container.scrollTop = Math.max(0, nextVisibleScrollTop - viewportInsetTop);
}

function eventModifiers(event: {
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}): KeyModifiers {
  return {
    shift: event.shiftKey,
    alt: event.altKey,
    control: event.ctrlKey,
    meta: event.metaKey,
    capsLock: false,
    numLock: false,
  };
}
