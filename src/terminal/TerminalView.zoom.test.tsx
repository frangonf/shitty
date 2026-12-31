import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { demoSnapshot } from "./snapshot";
import { TerminalView } from "./TerminalView";

it("remeasures the PTY and repaints without allocating the old grid at the new size", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("devicePixelRatio", 3);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.spyOn(window, "getComputedStyle").mockReturnValue({
    paddingLeft: "8px",
    paddingRight: "8px",
    paddingTop: "8px",
    paddingBottom: "8px",
  } as CSSStyleDeclaration);
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(208);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(216);
  const fonts = new Set<string>();
  const context = {
    font: "",
    measureText() {
      return {
        width: Number.parseFloat(this.font) * 5,
        actualBoundingBoxAscent: 6,
        actualBoundingBoxDescent: 1,
      };
    },
    setTransform() {},
    fillRect() {},
    fillText() {
      fonts.add(this.font);
    },
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
  const host = document.createElement("div");
  const root = createRoot(host);
  const snapshot = demoSnapshot();
  Object.defineProperty(snapshot, "fullDamage", { value: false });
  vi.spyOn(snapshot, "rowFlags").mockReturnValue(0);
  const resize = vi.fn();
  const render = (fontSize: number) =>
    act(() =>
      Promise.resolve(
        root.render(
          <TerminalView
            snapshot={snapshot}
            fontSize={fontSize}
            onGridSize={resize}
          />,
        ),
      ),
    );
  try {
    await render(8);
    const canvas = host.querySelector("canvas")!;
    expect(resize.mock.calls[0]?.[0]).toEqual({
      cols: 48,
      rows: 20,
      cellWidth: 4,
      cellHeight: 10,
    });
    expect(resize.mock.calls[0]?.[1]).toEqual({
      cols: 48,
      rows: 20,
      cellWidth: 12,
      cellHeight: 30,
    });
    expect([canvas.width, canvas.height]).toEqual([576, 600]);
    expect([...fonts].some((font) => font.includes("8px"))).toBe(true);
    fonts.clear();

    // The remote frame still has 48x20 cells. A full-size bitmap for it
    // would be sixteen times larger than the viewport.
    await render(32);
    expect(resize.mock.calls[1]?.[0]).toEqual({
      cols: 12,
      rows: 5,
      cellWidth: 16,
      cellHeight: 39,
    });
    expect(resize.mock.calls[1]?.[1]).toEqual({
      cols: 12,
      rows: 5,
      cellWidth: 48,
      cellHeight: 117,
    });
    expect([canvas.width, canvas.height]).toEqual([576, 585]);
    expect([canvas.style.width, canvas.style.height]).toEqual([
      "192px",
      "195px",
    ]);
    expect([...fonts].some((font) => font.includes("32px"))).toBe(true);
    await render(32);
    expect(resize).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
