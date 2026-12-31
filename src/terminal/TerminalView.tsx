import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";

import { deviceGrid, type GridDimensions } from "../connection";
import type { TerminalTheme } from "./appearance";
import type { ImageSurfaces } from "./terminalImages";
import { getRendererFlag } from "./rendererFlags";
import { fitGrid, measureGridMetrics, paintGrid } from "./gridRenderer";
import { ROW_DIRTY, type Snapshot } from "./snapshot";
import { TerminalGrid } from "./LiveVtSurface";
import { deriveLiveVtModel } from "./liveVtModel";
import { useTerminalPinch } from "./useTerminalPinch";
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
  images?: ImageSurfaces | undefined;
  htmlGrid?: { cellWidth: number; cellHeight: number } | null;
  fontSize?: number;
  onFontSize?: ((size: number) => void) | undefined;
  /**
   * Kept mounted and measured while the ShittyUI feed is presented, but
   * hidden and non-interactive so the feed owns the content area.
   */
  inactive?: boolean;
  theme?: TerminalTheme;
  onGridSize?: (css: GridDimensions, pixels: GridDimensions) => void;
  onFocusInput?: () => void;
  onMouse?: (input: MouseInput) => void;
  onScroll?: (deltaRows: number) => void;
  onRefreshRegion?: ((region: RefreshBounds) => void) | undefined;
}

function density() {
  return window.devicePixelRatio || 1;
}

// Moving between displays or changing zoom can leave the CSS box unchanged.
function watchDensity(notify: () => void) {
  let resolution: MediaQueryList | undefined;
  const update = () => {
    resolution?.removeEventListener?.("change", update);
    resolution = window.matchMedia?.(`(resolution: ${density()}dppx)`);
    resolution?.addEventListener?.("change", update);
    notify();
  };
  update();
  window.addEventListener("resize", update);
  return () => {
    window.removeEventListener("resize", update);
    resolution?.removeEventListener?.("change", update);
  };
}

function position(
  event:
    ReactPointerEvent<HTMLCanvasElement> | ReactWheelEvent<HTMLCanvasElement>,
) {
  const canvas = event.currentTarget;
  const bounds = canvas.getBoundingClientRect();
  const pixel = (offset: number, css: number, size: number) =>
    Math.max(0, Math.min(size - 1, Math.floor((offset * size) / (css || 1))));
  return {
    x: pixel(event.clientX - bounds.left, bounds.width, canvas.width),
    y: pixel(event.clientY - bounds.top, bounds.height, canvas.height),
  };
}

export function TerminalView({
  snapshot,
  images,
  htmlGrid = null,
  fontSize = TERMINAL_FONT_SIZE,
  onFontSize,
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
      htmlGrid && snapshot && !snapshot.images.length
        ? deriveLiveVtModel(snapshot, { fullScreen: true })
        : null,
    [snapshot, htmlGrid],
  );
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const paintedSnapshot = useRef<Snapshot | null>(null);
  const lastGrid = useRef("");
  const visibleGrid = useRef<ReturnType<typeof fitGrid> | null>(null);
  const paintedFontRevision = useRef(0);
  const paintedFontSize = useRef(fontSize);
  const paintedTheme = useRef(theme);
  const pendingMotion = useRef<MouseInput | null>(null);
  const capturedButtons = useRef(new Map<number, MouseInput["button"]>());
  const motionFrame = useRef(0);
  const pendingScrollRows = useRef(0);
  const scrollFrame = useRef(0);
  const cellHeight = useRef(fontSize * 1.2);
  const touchGesture = useRef<TerminalGesture | null>(null);
  const touchTracksMouse = useRef(false);
  const pinch = useTerminalPinch(
    touchGesture,
    fontSize,
    inactive || !snapshot || snapshot.mouseTracking || htmlGrid
      ? undefined
      : onFontSize,
  );
  const wheelRemainder = useRef(0);
  const debugPaint = useMemo(() => getRendererFlag("debugPaint"), []);
  const [fontRevision, setFontRevision] = useState(0);
  const dpr = useSyncExternalStore(watchDensity, density);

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
    const metrics = measureGridMetrics(context, fontSize, TERMINAL_FONT_FAMILY);
    if (cellHeight.current !== metrics.cellHeight) wheelRemainder.current = 0;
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
      // The old frame can have many more cells than will fit after zoom.
      // Bound the next paint immediately, ahead of the serialized PTY resize.
      const size = fitGrid(
        Math.max(0, container.clientWidth - horizontalPadding),
        Math.max(0, container.clientHeight - verticalPadding),
        metrics,
      );
      visibleGrid.current = size;
      cancelAnimationFrame(animationFrame);
      animationFrame = requestAnimationFrame(() => {
        const key = `${size.cols}x${size.rows}:${metrics.cellWidth}x${metrics.cellHeight}@${dpr}`;
        if (key === lastGrid.current) return;
        lastGrid.current = key;
        const css = {
          ...size,
          cellWidth: metrics.cellWidth,
          cellHeight: metrics.cellHeight,
        };
        onGridSize(css, deviceGrid(css, dpr));
      });
    };
    const observer = new ResizeObserver(publish);
    observer.observe(container);
    publish();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(animationFrame);
    };
  }, [fontRevision, onGridSize, fontSize, dpr]);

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
    const metrics = measureGridMetrics(context, fontSize, TERMINAL_FONT_FAMILY);
    cellHeight.current = metrics.cellHeight;
    const visible = visibleGrid.current ?? snapshot;
    const cols = Math.min(snapshot.cols, visible.cols);
    const rows = Math.min(snapshot.rows, visible.rows);
    const width = cols * metrics.cellWidth;
    const height = rows * metrics.cellHeight;
    const pixels = deviceGrid(
      {
        cols,
        rows,
        cellWidth: metrics.cellWidth,
        cellHeight: metrics.cellHeight,
      },
      dpr,
    );
    const backingWidth = cols * pixels.cellWidth;
    const backingHeight = rows * pixels.cellHeight;
    const resized =
      canvas.width !== backingWidth || canvas.height !== backingHeight;
    const fontChanged =
      paintedFontRevision.current !== fontRevision ||
      paintedFontSize.current !== fontSize;
    paintedFontSize.current = fontSize;
    const paletteChanged = paintedTheme.current !== theme;
    paintedFontRevision.current = fontRevision;
    paintedTheme.current = theme;
    if (resized) {
      canvas.width = backingWidth;
      canvas.height = backingHeight;
    }
    if (resized || fontChanged) {
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }
    context.setTransform(
      backingWidth / width,
      0,
      0,
      backingHeight / height,
      0,
      0,
    );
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
    const gridChanged =
      previous?.cols !== snapshot.cols || previous?.rows !== snapshot.rows;
    // Ghostty's row damage only describes text. Old pixels must disappear
    // even if the image moved, changed generation, or was deleted on clean rows.
    const repaintAll =
      resized ||
      gridChanged ||
      fontChanged ||
      paletteChanged ||
      skippedFrame ||
      !!snapshot.images.length ||
      !!previous?.images.length;
    paintGrid(
      context,
      snapshot,
      metrics,
      repaintAll,
      0,
      theme,
      cursorRepairRow,
      images,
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
  }, [
    snapshot,
    images,
    debugPaint,
    theme,
    fontRevision,
    inactive,
    onRefreshRegion,
    fontSize,
    dpr,
  ]);

  const mouseInput = (
    event: ReactPointerEvent<HTMLCanvasElement>,
    action: MouseInput["action"],
  ): MouseInput => {
    return {
      action,
      button: pointerMouseButton(
        event.pointerType,
        event.button,
        action,
        event.buttons,
      ),
      ...position(event),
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
      onMouse({
        action: "press",
        button: event.deltaY < 0 ? "four" : "five",
        ...position(event),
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
    if (
      pinch.handle(event) ||
      touchGesture.current?.pointerId !== event.pointerId
    )
      return;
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
            fontSize={fontSize}
            theme={theme}
          />
        </div>
      )}
      <canvas
        ref={canvasRef}
        style={
          pinch.preview
            ? {
                transform: `scale(${pinch.preview.size / fontSize})`,
                transformOrigin: pinch.preview.origin,
              }
            : undefined
        }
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
          if (
            event.pointerType === "touch" &&
            (pinch.begin(event, touchTracksMouse.current) ||
              touchGesture.current)
          )
            return;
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
            if (pinch.handle(event)) return;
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
            if (pinch.handle(event) || !updateTouch(event)) return;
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
      {pinch.preview !== null && (
        <output className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded border border-zinc-700 bg-zinc-900 px-3 py-1 text-sm text-zinc-100 tabular-nums">
          {pinch.preview.size} px
        </output>
      )}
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
