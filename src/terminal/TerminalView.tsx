import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";

import type { TerminalTheme } from "./appearance";
import { getRendererFlag } from "./rendererFlags";
import {
  fitGrid,
  measureGridMetrics,
  paintGrid,
  type GridSize,
} from "./gridRenderer";
import { ROW_DIRTY, type Snapshot } from "./snapshot";
import { TerminalGrid } from "./LiveVtSurface";
import { deriveLiveVtModel } from "./liveVtModel";
import { clipRefreshBounds, type RefreshBounds } from "./refreshBounds";
import {
  TERMINAL_FONT_FAMILY,
  TERMINAL_FONT_SIZE,
  waitForTerminalFont,
} from "./terminalFont";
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
  htmlGrid?: { cellWidth: number; cellHeight: number } | null;
  /**
   * Kept mounted and measured while the ShittyUI feed is presented, but
   * hidden and non-interactive so the feed owns the content area.
   */
  inactive?: boolean;
  theme?: TerminalTheme;
  onGridSize?: (
    size: GridSize & { cellWidth: number; cellHeight: number },
  ) => void;
  onFocusInput?: () => void;
  onMouse?: (input: MouseInput) => void;
  onScroll?: (deltaRows: number) => void;
  onRefreshRegion?: ((region: RefreshBounds) => void) | undefined;
}

export function TerminalView({
  snapshot,
  htmlGrid = null,
  inactive = false,
  theme = "dark",
  onGridSize,
  onFocusInput,
  onMouse,
  onScroll,
  onRefreshRegion,
}: TerminalViewProps) {
  const screen = useMemo(
    () =>
      htmlGrid && snapshot
        ? deriveLiveVtModel(snapshot, { fullScreen: true })
        : null,
    [snapshot, htmlGrid],
  );
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const paintedSnapshot = useRef<Snapshot | null>(null);
  const lastGrid = useRef("");
  const paintedFontRevision = useRef(0);
  const paintedTheme = useRef(theme);
  const pendingMotion = useRef<MouseInput | null>(null);
  const capturedButtons = useRef(new Map<number, MouseInput["button"]>());
  const motionFrame = useRef(0);
  const pendingScrollRows = useRef(0);
  const scrollFrame = useRef(0);
  const cellHeight = useRef(TERMINAL_FONT_SIZE * 1.2);
  const touchGesture = useRef<TerminalGesture | null>(null);
  const touchTracksMouse = useRef(false);
  const wheelRemainder = useRef(0);
  const debugPaint = useMemo(() => getRendererFlag("debugPaint"), []);
  const [fontRevision, setFontRevision] = useState(0);

  useEffect(() => {
    let active = true;
    const fonts = document.fonts;
    void waitForTerminalFont(fonts).then((settledBeforeTimeout) => {
      if (!active) return;
      lastGrid.current = "";
      setFontRevision((revision) => revision + 1);
      if (!settledBeforeTimeout && fonts) {
        void fonts.ready.then(() => {
          if (!active) return;
          lastGrid.current = "";
          setFontRevision((revision) => revision + 1);
        });
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (fontRevision === 0 || !container || !canvas || !onGridSize) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const metrics = measureGridMetrics(
      context,
      TERMINAL_FONT_SIZE,
      TERMINAL_FONT_FAMILY,
    );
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
      });
    };
    const observer = new ResizeObserver(publish);
    observer.observe(container);
    publish();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(animationFrame);
    };
  }, [fontRevision, onGridSize]);

  useEffect(
    () => () => {
      cancelAnimationFrame(motionFrame.current);
      cancelAnimationFrame(scrollFrame.current);
    },
    [],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (fontRevision === 0 || !canvas || !snapshot) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const dpr = window.devicePixelRatio || 1;
    const metrics = measureGridMetrics(
      context,
      TERMINAL_FONT_SIZE,
      TERMINAL_FONT_FAMILY,
    );
    cellHeight.current = metrics.cellHeight;
    const width = snapshot.cols * metrics.cellWidth;
    const height = snapshot.rows * metrics.cellHeight;
    const backingWidth = Math.round(width * dpr);
    const backingHeight = Math.round(height * dpr);
    const resized =
      canvas.width !== backingWidth || canvas.height !== backingHeight;
    const fontChanged = paintedFontRevision.current !== fontRevision;
    const paletteChanged = paintedTheme.current !== theme;
    paintedFontRevision.current = fontRevision;
    paintedTheme.current = theme;
    if (resized) {
      canvas.width = backingWidth;
      canvas.height = backingHeight;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    const started = performance.now();
    const previous = paintedSnapshot.current;
    paintedSnapshot.current = snapshot;
    const cursorChanged =
      !previous ||
      snapshot.cursorVisible !== previous.cursorVisible ||
      snapshot.cursorX !== previous.cursorX ||
      snapshot.cursorY !== previous.cursorY ||
      snapshot.cursorStyle !== previous.cursorStyle;
    const cursorRepairRow =
      cursorChanged && previous?.cursorVisible ? previous.cursorY : -1;
    const skippedFrame =
      previous !== null && snapshot.sequence > previous.sequence + 1;
    const repaintAll = resized || fontChanged || paletteChanged || skippedFrame;
    paintGrid(
      context,
      snapshot,
      metrics,
      repaintAll,
      0,
      theme,
      cursorRepairRow,
    );
    // Dirty rows describe one frame. Repainting it for another reason must not
    // refresh those rows on the panel again.
    if (
      onRefreshRegion &&
      !inactive &&
      snapshot !== previous &&
      !repaintAll &&
      !snapshot.fullDamage
    ) {
      let first = snapshot.rows;
      let last = -1;
      for (let row = 0; row < snapshot.rows; row += 1) {
        if (
          (snapshot.rowFlags(row) & ROW_DIRTY) === 0 &&
          row !== cursorRepairRow &&
          !(cursorChanged && snapshot.cursorVisible && row === snapshot.cursorY)
        )
          continue;
        first = Math.min(first, row);
        last = Math.max(last, row);
      }
      const container = containerRef.current;
      if (first <= last && container) {
        const bounds = canvas.getBoundingClientRect();
        onRefreshRegion(
          clipRefreshBounds(
            {
              left: bounds.left,
              top: bounds.top + first * metrics.cellHeight,
              right: bounds.right,
              bottom: bounds.top + (last + 1) * metrics.cellHeight,
            },
            container.getBoundingClientRect(),
          ),
        );
      }
    }
    if (debugPaint) {
      console.debug(
        `[shitty] painted ${snapshot.cols}x${snapshot.rows} in ${(
          performance.now() - started
        ).toFixed(1)}ms`,
      );
    }
  }, [snapshot, debugPaint, theme, fontRevision, inactive, onRefreshRegion]);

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

  const flushMotion = (): void => {
    if (motionFrame.current) cancelAnimationFrame(motionFrame.current);
    motionFrame.current = 0;
    const latest = pendingMotion.current;
    pendingMotion.current = null;
    if (latest) onMouse?.(latest);
  };

  const sendMotion = (input: MouseInput): void => {
    pendingMotion.current = input;
    if (motionFrame.current !== 0) return;
    motionFrame.current = requestAnimationFrame(flushMotion);
  };

  const releaseButton = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const button = capturedButtons.current.get(event.pointerId);
    if (button === undefined) return;
    capturedButtons.current.delete(event.pointerId);
    flushMotion();
    if (snapshot?.mouseTracking) {
      onMouse?.({
        ...mouseInput(event, "release"),
        button,
        anyButtonPressed: false,
      });
    }
  };

  const sendScroll = (deltaRows: number): void => {
    pendingScrollRows.current += deltaRows;
    if (scrollFrame.current !== 0) return;
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = 0;
      const rows = pendingScrollRows.current;
      pendingScrollRows.current = 0;
      if (rows !== 0) onScroll?.(rows);
    });
  };

  const onWheel = (event: ReactWheelEvent<HTMLCanvasElement>): void => {
    if (!snapshot || event.deltaY === 0) return;
    if (snapshot.mouseTracking && onMouse) {
      event.preventDefault();
      flushMotion();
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
    if (rows !== 0) sendScroll(rows);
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
      event.timeStamp,
    );
    touchGesture.current = update.gesture;
    if (!touchTracksMouse.current && update.deltaRows !== 0) {
      sendScroll(update.deltaRows);
    }
    return update.gesture;
  };

  const focusInput = (): void => {
    onFocusInput?.();
  };

  const cancelPointer = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType !== "touch") {
      releaseButton(event);
      return;
    }
    if (touchGesture.current?.pointerId !== event.pointerId) return;
    flushMotion();
    if (touchTracksMouse.current) onMouse?.(mouseInput(event, "release"));
    touchGesture.current = null;
    touchTracksMouse.current = false;
  };

  return (
    <div
      ref={containerRef}
      className={`relative min-h-0 flex-1 overflow-hidden bg-[var(--workspace-background)] p-2 ${
        inactive ? "pointer-events-none opacity-0" : ""
      }`}
    >
      {/* Keep the measured canvas as the single input and gesture target. */}
      {screen && htmlGrid && (
        <div className="terminal-font pointer-events-none absolute top-2 left-2">
          <TerminalGrid
            model={screen}
            cellWidth={htmlGrid.cellWidth}
            cellHeight={htmlGrid.cellHeight}
            theme={theme}
          />
        </div>
      )}
      <canvas
        ref={canvasRef}
        aria-hidden={!!screen || inactive}
        className={`max-w-none touch-none ${snapshot ? "" : "hidden"} ${screen ? "opacity-0" : ""}`}
        role="img"
        aria-label={
          snapshot
            ? `Terminal grid ${snapshot.cols} by ${snapshot.rows}`
            : "Terminal grid"
        }
        onPointerDown={(event) => {
          // A default mouse press would blur the textarea after focusInput().
          event.preventDefault();
          if (event.pointerType === "touch" && touchGesture.current) return;
          flushMotion();
          if (event.pointerType === "touch") {
            touchGesture.current = beginTerminalGesture(
              event.pointerId,
              event.clientX,
              event.clientY,
              event.timeStamp,
            );
            touchTracksMouse.current = snapshot?.mouseTracking === true;
            event.currentTarget.setPointerCapture(event.pointerId);
            if (touchTracksMouse.current && onMouse) {
              onMouse(mouseInput(event, "press"));
            }
            return;
          }
          focusInput();
          if (!snapshot?.mouseTracking || !onMouse) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          const press = mouseInput(event, "press");
          capturedButtons.current.set(event.pointerId, press.button);
          onMouse(press);
        }}
        onPointerUp={(event) => {
          if (event.pointerType === "touch") {
            event.preventDefault();
            const gesture = updateTouch(event);
            if (!gesture) return;
            flushMotion();
            if (touchTracksMouse.current && onMouse) {
              onMouse(mouseInput(event, "release"));
            }
            if (finishTerminalGesture(gesture) === "tap") {
              focusInput();
            }
            touchGesture.current = null;
            touchTracksMouse.current = false;
          } else if (capturedButtons.current.has(event.pointerId)) {
            event.preventDefault();
            releaseButton(event);
          }
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onPointerMove={(event) => {
          if (event.pointerType === "touch") {
            event.preventDefault();
            if (!updateTouch(event)) return;
            if (touchTracksMouse.current && onMouse) {
              sendMotion(mouseInput(event, "motion"));
            }
            return;
          }
          if (!snapshot?.mouseTracking || !onMouse) return;
          sendMotion(mouseInput(event, "motion"));
        }}
        onLostPointerCapture={cancelPointer}
        onPointerCancel={cancelPointer}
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
