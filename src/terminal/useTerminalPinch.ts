import { useRef, useState, type PointerEvent, type RefObject } from "react";
import { clampFontSize } from "./terminalFont";
import type { TerminalGesture } from "./terminalGesture";

type Touch = PointerEvent<HTMLCanvasElement>;
type Point = { x: number; y: number };

interface Pinch {
  fingers: Map<number, Point>;
  distance: number;
  size: number;
  origin: string;
  preview: number | null;
}

function separation(fingers: Map<number, Point>): number {
  const [a, b] = fingers.values();
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
}

/** Only claim an undecided first touch. An existing scroll or remote mouse
 * drag belongs to the first finger until it is released. */
export function useTerminalPinch(
  gestureRef: RefObject<TerminalGesture | null>,
  fontSize: number,
  onFontSize: ((size: number) => void) | undefined,
) {
  const pinch = useRef<Pinch | null>(null);
  const [preview, setPreview] = useState<{
    size: number;
    origin: string;
  } | null>(null);
  const begin = (event: Touch, tracksMouse: boolean) => {
    if (pinch.current) return true;
    const first = gestureRef.current;
    if (
      !first ||
      first.dragged ||
      tracksMouse ||
      !onFontSize ||
      event.pointerId === first.pointerId
    )
      return false;
    const fingers = new Map([
      [first.pointerId, { x: first.startX, y: first.startY }],
      [event.pointerId, { x: event.clientX, y: event.clientY }],
    ]);
    event.currentTarget.setPointerCapture(event.pointerId);
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = (first.startX + event.clientX) / 2 - bounds.left;
    const y = (first.startY + event.clientY) / 2 - bounds.top;
    pinch.current = {
      fingers,
      distance: separation(fingers),
      size: fontSize,
      origin: `${x}px ${y}px`,
      preview: null,
    };
    return true;
  };

  const handle = (event: Touch) => {
    const current = pinch.current;
    if (!current) return false;
    const { fingers } = current;
    const point = fingers.get(event.pointerId);
    if (!point) return true;
    const released = event.type === "pointerup";
    if (fingers.size === 2 && (event.type === "pointermove" || released)) {
      point.x = event.clientX;
      point.y = event.clientY;
      const change = separation(fingers) - current.distance;
      // Ignore contact jitter. Limit the gain if both fingers start together.
      if (current.preview !== null || Math.abs(change) >= 8) {
        const size = clampFontSize(
          current.size * (1 + change / Math.max(40, current.distance)),
        );
        if (!released && size !== current.preview)
          setPreview({ size, origin: current.origin });
        current.preview = size;
      }
    }
    if (event.type === "pointermove") return true;
    fingers.delete(event.pointerId);
    if (fingers.size === 1) {
      const first = gestureRef.current;
      if (
        released &&
        current.preview === null &&
        first &&
        fingers.has(first.pointerId)
      ) {
        // A brief second tap still lets the original finger scroll, but
        // lifting it must not focus the keyboard.
        gestureRef.current = { ...first, dragged: true };
        pinch.current = null;
      } else {
        gestureRef.current = null;
        setPreview(null);
        if (
          released &&
          current.preview !== null &&
          current.preview !== current.size
        )
          onFontSize?.(current.preview);
      }
    } else {
      pinch.current = null;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    return true;
  };
  return { begin, handle, preview };
}
