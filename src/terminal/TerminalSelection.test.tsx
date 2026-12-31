import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { TerminalSelection } from "./TerminalSelection";
import { demoSnapshot } from "./snapshot";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("fits the bitmap when a previous frame is selected during a resize", () => {
  vi.stubGlobal("devicePixelRatio", 2.5);
  vi.stubGlobal("innerWidth", 320);
  vi.stubGlobal("innerHeight", 650);
  vi.spyOn(
    HTMLCanvasElement.prototype,
    "getBoundingClientRect",
  ).mockReturnValue(new DOMRect(8, 88, 304, 260));
  const context = {
    measureText: () => ({
      width: 90,
      actualBoundingBoxAscent: 13,
      actualBoundingBoxDescent: 3,
    }),
    setTransform: vi.fn(),
    fillRect: vi.fn(),
    fillText: vi.fn(),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <TerminalSelection
          snapshot={demoSnapshot()}
          cellWidth={19}
          cellHeight={39}
          theme="dark"
          onClose={vi.fn()}
        />,
      ),
    );
    const canvas = host.querySelector("canvas")!;
    expect([canvas.width, canvas.height]).toEqual([760, 650]);
    expect(context.setTransform).toHaveBeenCalledWith(
      760 / (48 * 9),
      0,
      0,
      650 / (20 * 20),
      0,
      0,
    );
    expect(context.fillText).toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});

it("selects by drag or two taps, ignores extra touches and keeps the range for a copy retry", async () => {
  const snapshot = demoSnapshot();
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(new Error("denied"))
    .mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const onClose = vi.fn();
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <TerminalSelection
          snapshot={snapshot}
          cellWidth={10}
          cellHeight={20}
          theme="dark"
          onClose={onClose}
        />,
      ),
    );
    const area = host.querySelector("canvas")!.parentElement!;
    area.setPointerCapture = vi.fn();
    vi.spyOn(area, "getBoundingClientRect").mockReturnValue(
      new DOMRect(10, 20, snapshot.cols * 10, snapshot.rows * 20),
    );
    const copy = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Copy",
    )!;
    const touch = (type: string, col: number, id = 1) =>
      act(() => {
        area.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerType: "touch",
            pointerId: id,
            clientX: 15 + col * 10,
            clientY: 50,
          }),
        );
      });
    const text = () => host.querySelector('[role="status"]')!.textContent;

    expect(copy.disabled).toBe(true);
    touch("pointerdown", 7);
    touch("pointerdown", 30, 2);
    touch("pointermove", 3);
    touch("pointerup", 30, 2);
    touch("pointerup", 2);
    expect(text()).toBe("shitty");
    touch("pointerdown", 15);
    touch("pointermove", 25);
    touch("pointercancel", 25);
    expect(text()).toBe("shitty");

    for (const col of [11, 17]) {
      touch("pointerdown", col);
      touch("pointerup", col);
      touch("lostpointercapture", col);
    }
    expect(text()).toBe("Ghostty");
    expect(writeText).not.toHaveBeenCalled();
    vi.spyOn(copy, "getBoundingClientRect").mockReturnValue(
      new DOMRect(5, 5, 60, 44),
    );
    const release = async (clientX: number) => {
      const event = Object.assign(
        new Event("touchend", { bubbles: true, cancelable: true }),
        {
          changedTouches: [{ clientX, clientY: 20 }],
          touches: [],
        },
      );
      await act(() => Promise.resolve(copy.dispatchEvent(event)));
      expect(event.defaultPrevented).toBe(true);
    };
    await release(100);
    expect(writeText).not.toHaveBeenCalled();
    await release(30);
    expect(text()).toContain("Copy failed");
    expect(onClose).not.toHaveBeenCalled();
    await act(() => Promise.resolve(copy.click()));
    expect(writeText.mock.calls).toEqual([["Ghostty"], ["Ghostty"]]);
    expect(onClose).toHaveBeenCalledWith(true);
  } finally {
    act(() => root.unmount());
  }
});
