const TAP_SLOP_PX = 8;
const TOUCH_SCROLL_GAIN = 1.5;

export interface TerminalGesture {
  pointerId: number;
  startX: number;
  startY: number;
  lastY: number;
  remainderY: number;
  dragged: boolean;
}

export interface TerminalGestureUpdate {
  gesture: TerminalGesture;
  deltaRows: number;
}

export function beginTerminalGesture(
  pointerId: number,
  x: number,
  y: number,
): TerminalGesture {
  return {
    pointerId,
    startX: x,
    startY: y,
    lastY: y,
    remainderY: 0,
    dragged: false,
  };
}

export function updateTerminalGesture(
  gesture: TerminalGesture,
  x: number,
  y: number,
  cellHeight: number,
): TerminalGestureUpdate {
  const dragged =
    gesture.dragged ||
    Math.hypot(x - gesture.startX, y - gesture.startY) > TAP_SLOP_PX;
  if (!dragged || !Number.isFinite(cellHeight) || cellHeight <= 0) {
    return { gesture: { ...gesture, dragged }, deltaRows: 0 };
  }

  const originY = gesture.dragged ? gesture.lastY : gesture.startY;
  const pixels = (y - originY) * TOUCH_SCROLL_GAIN + gesture.remainderY;
  const wholeRows = Math.trunc(pixels / cellHeight);
  const deltaRows = wholeRows === 0 ? 0 : -wholeRows;
  return {
    gesture: {
      ...gesture,
      dragged,
      lastY: y,
      remainderY: pixels + deltaRows * cellHeight,
    },
    deltaRows,
  };
}

export function finishTerminalGesture(
  gesture: TerminalGesture,
): "tap" | "drag" {
  return gesture.dragged ? "drag" : "tap";
}
