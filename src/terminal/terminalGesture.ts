const TAP_SLOP_PX = 8;
const MIN_SCROLL_GAIN = 1.25;
const MAX_SCROLL_GAIN = 2.5;
const VELOCITY_GAIN = 0.5;

export interface TerminalGesture {
  pointerId: number;
  startX: number;
  startY: number;
  lastY: number;
  remainderY: number;
  lastTime: number;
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
  timestamp: number,
): TerminalGesture {
  return {
    pointerId,
    startX: x,
    startY: y,
    lastY: y,
    remainderY: 0,
    lastTime: timestamp,
    dragged: false,
  };
}

export function updateTerminalGesture(
  gesture: TerminalGesture,
  x: number,
  y: number,
  cellHeight: number,
  timestamp: number,
): TerminalGestureUpdate {
  const dragged =
    gesture.dragged ||
    Math.hypot(x - gesture.startX, y - gesture.startY) > TAP_SLOP_PX;
  if (!dragged || !Number.isFinite(cellHeight) || cellHeight <= 0) {
    return { gesture: { ...gesture, dragged }, deltaRows: 0 };
  }

  const originY = gesture.dragged ? gesture.lastY : gesture.startY;
  const elapsed = Math.max(1, timestamp - gesture.lastTime);
  const movement = y - originY;
  const velocity = Math.abs(movement) / elapsed;
  const gain = Math.min(
    MAX_SCROLL_GAIN,
    MIN_SCROLL_GAIN + velocity * VELOCITY_GAIN,
  );
  const pixels = movement * gain + gesture.remainderY;
  const wholeRows = Math.trunc(pixels / cellHeight);
  const deltaRows = wholeRows === 0 ? 0 : -wholeRows;
  return {
    gesture: {
      ...gesture,
      dragged,
      lastY: y,
      remainderY: pixels + deltaRows * cellHeight,
      lastTime: timestamp,
    },
    deltaRows,
  };
}

export function finishTerminalGesture(
  gesture: TerminalGesture,
): "tap" | "drag" {
  return gesture.dragged ? "drag" : "tap";
}
