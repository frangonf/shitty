import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { demoSnapshot } from "./snapshot";
import type { MouseInput } from "./terminalInput";
import { TerminalView } from "./TerminalView";

let root: Root;

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function terminal(mouseTracking = true) {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const host = document.createElement("div");
  root = createRoot(host);
  const snapshot = demoSnapshot();
  Object.defineProperty(snapshot, "mouseTracking", { value: mouseTracking });
  const mouse: MouseInput[] = [];
  const focus = vi.fn();
  const scroll = vi.fn();
  await act(() =>
    Promise.resolve(
      root.render(
        <TerminalView
          snapshot={snapshot}
          onMouse={(input) => mouse.push(input)}
          onFocusInput={focus}
          onScroll={scroll}
        />,
      ),
    ),
  );
  const canvas = host.querySelector("canvas")!;
  canvas.getBoundingClientRect = () =>
    new DOMRect(0, 0, canvas.width, canvas.height);
  const captured = new Set<number>();
  canvas.setPointerCapture = (id) => captured.add(id);
  canvas.hasPointerCapture = (id) => captured.has(id);
  canvas.releasePointerCapture = (id) => captured.delete(id);
  const send = (
    type: string,
    pointerId: number,
    x: number,
    pointerType = "touch",
    y = 10,
  ) => {
    canvas.dispatchEvent(
      new PointerEvent(type, {
        pointerId,
        pointerType,
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        button: type === "pointercancel" ? -1 : 0,
        buttons: type === "pointerdown" || type === "pointermove" ? 1 : 0,
      }),
    );
  };
  return { send, mouse, focus, scroll, captured };
}

it.each(["touch", "mouse"])(
  "flushes the last %s motion before a quick release",
  async (type) => {
    const { send, mouse } = await terminal();
    send("pointerdown", 1, 10, type);
    send("pointermove", 1, 20, type);
    send("pointermove", 1, 30, type);
    expect(mouse).toHaveLength(1);
    send("pointerup", 1, 35, type);
    expect(
      mouse.map(({ action, x, anyButtonPressed }) => [
        action,
        x,
        anyButtonPressed,
      ]),
    ).toEqual([
      ["press", 10, true],
      ["motion", 30, true],
      ["release", 35, false],
    ]);
    vi.advanceTimersToNextFrame();
    expect(mouse).toHaveLength(3);
  },
);

it.each(["pointerup", "pointercancel"])(
  "ignores a second touch through its %s",
  async (end) => {
    const { send, mouse, focus, captured } = await terminal();
    send("pointerdown", 1, 10);
    send("pointerdown", 2, 80);
    send("pointermove", 1, 30);
    send("pointermove", 2, 83);
    vi.advanceTimersToNextFrame();
    send(end, 2, 83);
    expect(captured).toEqual(new Set([1]));
    send("pointerup", 1, 40);
    expect(mouse.map(({ action, x }) => [action, x])).toEqual([
      ["press", 10],
      ["motion", 30],
      ["release", 40],
    ]);
    expect(focus).not.toHaveBeenCalled();
    expect(captured.size).toBe(0);
  },
);

it.each(["touch", "mouse"])(
  "flushes cancelled %s input exactly once and accepts the next tap",
  async (type) => {
    const { send, mouse, focus } = await terminal();
    send("pointerdown", 1, 10, type);
    send("pointermove", 1, 30, type);
    send("pointercancel", 1, 30, type);
    send("lostpointercapture", 1, 30, type);
    focus.mockClear();
    send("pointerdown", 2, 40);
    send("pointerup", 2, 40);
    vi.advanceTimersToNextFrame();
    expect(mouse.map(({ action }) => action)).toEqual([
      "press",
      "motion",
      "release",
      "press",
      "release",
    ]);
    expect(focus).toHaveBeenCalledOnce();
  },
);

it("keeps a scroll owned by the first finger without focusing on the second tap", async () => {
  const { send, scroll, focus, mouse } = await terminal(false);
  send("pointerdown", 1, 10);
  send("pointerdown", 2, 80);
  send("pointerup", 2, 80);
  send("pointermove", 1, 10, "touch", 90);
  send("pointerup", 1, 10, "touch", 90);
  vi.advanceTimersToNextFrame();
  expect(scroll).toHaveBeenCalledOnce();
  expect(focus).not.toHaveBeenCalled();
  expect(mouse).toEqual([]);
});
