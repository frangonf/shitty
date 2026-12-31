import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TerminalView } from "./TerminalView";
import type { MouseInput } from "./terminalInput";
import { demoSnapshot, ROW_DIRTY } from "./snapshot";
import { TERMINAL_FONT_LOAD_TIMEOUT_MS } from "./terminalFont";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe("terminal font readiness", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("uses bounded fallback metrics and remeasures when a slow font arrives", async () => {
    vi.useFakeTimers();
    let resolveFont!: (faces: FontFace[]) => void;
    const loaded = new Promise<FontFace[]>((resolve) => {
      resolveFont = resolve;
    });
    const fontReady = loaded.then(() => undefined);
    const fonts = {
      load: vi.fn(() => loaded),
      ready: fontReady,
    };
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: fonts,
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      font: "",
      measureText: () => ({
        width: 90,
        actualBoundingBoxAscent: 13,
        actualBoundingBoxDescent: 3,
      }),
    } as unknown as CanvasRenderingContext2D);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly callback: ResizeObserverCallback) {}
        observe(): void {
          this.callback([], this as unknown as ResizeObserver);
        }
        disconnect(): void {}
      },
    );
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {});
    vi.spyOn(window, "getComputedStyle").mockReturnValue({
      paddingLeft: "0px",
      paddingRight: "0px",
      paddingTop: "0px",
      paddingBottom: "0px",
    } as CSSStyleDeclaration);
    const onGridSize = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => {
      root.render(<TerminalView snapshot={null} onGridSize={onGridSize} />);
    });
    expect(onGridSize).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TERMINAL_FONT_LOAD_TIMEOUT_MS);
    });
    expect(onGridSize).toHaveBeenCalledOnce();

    await act(async () => {
      resolveFont([]);
      await fontReady;
    });
    expect(onGridSize).toHaveBeenCalledTimes(2);

    act(() => root.unmount());
    host.remove();
  });

  it("prevents a mouse press from taking focus back from terminal input", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const node = document.createElement("div");
    const root = createRoot(node);
    const onFocusInput = vi.fn();
    try {
      await act(() =>
        Promise.resolve(
          root.render(
            <TerminalView
              snapshot={demoSnapshot()}
              onFocusInput={onFocusInput}
            />,
          ),
        ),
      );
      const press = new PointerEvent("pointerdown", {
        pointerType: "mouse",
        bubbles: true,
        cancelable: true,
      });
      node.querySelector("canvas")!.dispatchEvent(press);
      expect(onFocusInput).toHaveBeenCalledOnce();
      expect(press.defaultPrevented).toBe(true);
    } finally {
      act(() => root.unmount());
    }
  });

  it("keeps the HTML grid in CSS pixels and sends device pixels for resizes, drags and the wheel", async () => {
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { load: () => Promise.resolve([]), ready: Promise.resolve() },
    });
    vi.stubGlobal("devicePixelRatio", 1.5);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.spyOn(window, "getComputedStyle").mockReturnValue({
      paddingLeft: "0",
      paddingRight: "0",
      paddingTop: "0",
      paddingBottom: "0",
    } as CSSStyleDeclaration);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      measureText: () => ({
        width: 90,
        actualBoundingBoxAscent: 13,
        actualBoundingBoxDescent: 3,
      }),
      setTransform() {},
      fillRect() {},
      fillText() {},
    } as unknown as CanvasRenderingContext2D);
    const snapshot = demoSnapshot();
    // Give the measured viewport enough room for every cell. During a
    // pending zoom the renderer clips the backing store to this rectangle.
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(
      snapshot.cols * 9,
    );
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(
      snapshot.rows * 20,
    );
    Object.defineProperty(snapshot, "mouseTracking", { value: true });
    const host = document.createElement("div");
    const root = createRoot(host);
    const onGridSize = vi.fn();
    const onMouse = vi.fn<(input: MouseInput) => void>();
    const frames = new Map<number, FrameRequestCallback>();
    let id = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frames.set(++id, cb);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (key: number) => frames.delete(key));
    const flush = () => {
      for (const [key, frame] of frames) {
        frames.delete(key);
        frame(0);
      }
    };
    try {
      await act(() =>
        Promise.resolve(
          root.render(
            <TerminalView
              snapshot={snapshot}
              onGridSize={onGridSize}
              onMouse={onMouse}
            />,
          ),
        ),
      );
      flush();
      expect(onGridSize).toHaveBeenLastCalledWith(
        expect.objectContaining({ cellWidth: 9, cellHeight: 20 }),
        expect.objectContaining({ cellWidth: 14, cellHeight: 30 }),
      );
      const canvas = host.querySelector("canvas")!;
      expect(canvas.width).toBe(snapshot.cols * 14);
      expect(canvas.height).toBe(snapshot.rows * 30);
      canvas.setPointerCapture = vi.fn();
      canvas.hasPointerCapture = () => false;
      canvas.getBoundingClientRect = () =>
        new DOMRect(5, 6, snapshot.cols * 9, snapshot.rows * 20);
      const position = { bubbles: true, clientX: 23, clientY: 46 };
      const pointer = (type: string, buttons: number) =>
        canvas.dispatchEvent(
          new PointerEvent(type, {
            ...position,
            pointerType: "mouse",
            buttons,
          }),
        );
      pointer("pointermove", 0);
      flush();
      pointer("pointerdown", 1);
      pointer("pointermove", 1);
      pointer("pointerup", 0);
      flush();
      canvas.dispatchEvent(new WheelEvent("wheel", { ...position, deltaY: 1 }));
      expect(
        onMouse.mock.calls.map(([input]) => [
          input.action,
          input.button,
          input.x,
          input.y,
        ]),
      ).toEqual([
        ["motion", null, 28, 60],
        ["press", "left", 28, 60],
        ["motion", "left", 28, 60],
        ["release", "left", 28, 60],
        ["press", "five", 28, 60],
      ]);
      onMouse.mockClear();
      const pen = (type: string, button: number, buttons: number) =>
        canvas.dispatchEvent(
          new PointerEvent(type, {
            ...position,
            pointerType: "pen",
            pointerId: 17,
            button,
            buttons,
          }),
        );
      pen("pointerdown", 2, 2);
      pen("lostpointercapture", -1, 0);
      pen("pointerup", 2, 0);
      pen("pointerdown", 2, 2);
      pen("pointercancel", -1, 0);
      pen("lostpointercapture", -1, 0);
      expect(
        onMouse.mock.calls.map(([input]) => [
          input.action,
          input.button,
          input.anyButtonPressed,
        ]),
      ).toEqual([
        ["press", "right", true],
        ["release", "right", false],
        ["press", "right", true],
        ["release", "right", false],
      ]);
      vi.stubGlobal("devicePixelRatio", 2);
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });
      flush();
      expect(onGridSize).toHaveBeenLastCalledWith(
        expect.objectContaining({ cellWidth: 9, cellHeight: 20 }),
        expect.objectContaining({ cellWidth: 18, cellHeight: 40 }),
      );
      expect(canvas.width).toBe(snapshot.cols * 18);
    } finally {
      act(() => root.unmount());
    }
  });

  it("switches full primary and alternate grids without replacing the input canvas", async () => {
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { load: () => Promise.resolve([]), ready: Promise.resolve() },
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const node = document.createElement("div");
    const root = createRoot(node);
    const size = { cellWidth: 9, cellHeight: 18 };
    try {
      const primary = demoSnapshot();
      await act(() =>
        Promise.resolve(
          root.render(<TerminalView snapshot={primary} htmlGrid={size} />),
        ),
      );
      const canvas = node.querySelector("canvas");
      expect(canvas?.getAttribute("aria-hidden")).toBe("true");
      expect(node.querySelectorAll("[data-vt-row]")).toHaveLength(primary.rows);
      const alt = demoSnapshot();
      Object.defineProperty(alt, "altScreen", { value: true });
      act(() => root.render(<TerminalView snapshot={alt} htmlGrid={size} />));
      const screen = node.querySelector(
        '[aria-label="Live alternate-screen terminal"]',
      );
      expect(screen?.getAttribute("aria-colcount")).toBe(String(alt.cols));
      expect(screen?.getAttribute("aria-rowcount")).toBe(String(alt.rows));
      act(() => root.render(<TerminalView snapshot={alt} />));
      expect(node.querySelector('[role="grid"]')).toBeNull();
      expect(node.querySelector("canvas")).toBe(canvas);
      expect(canvas?.getAttribute("aria-hidden")).toBe("false");
    } finally {
      act(() => root.unmount());
    }
  });

  it("repaints clean canvas rows when the E-ink palette changes", async () => {
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { load: () => Promise.resolve([]), ready: Promise.resolve() },
    });
    const colors: string[] = [];
    const context = {
      fillStyle: "",
      measureText: () => ({
        width: 90,
        actualBoundingBoxAscent: 13,
        actualBoundingBoxDescent: 3,
      }),
      setTransform() {},
      fillRect() {
        colors.push(this.fillStyle);
      },
      fillText() {},
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
    const snapshot = demoSnapshot();
    Object.defineProperty(snapshot, "fullDamage", { value: false });
    vi.spyOn(snapshot, "rowFlags").mockReturnValue(0);
    const root = createRoot(document.createElement("div"));

    try {
      await act(() =>
        Promise.resolve(root.render(<TerminalView snapshot={snapshot} />)),
      );
      expect(colors[0]).toBe("rgb(10, 10, 10)");
      colors.length = 0;

      act(() => root.render(<TerminalView snapshot={snapshot} theme="eink" />));
      expect(colors[0]).toBe("rgb(255, 255, 255)");
      colors.length = 0;

      act(() => root.render(<TerminalView snapshot={snapshot} />));
      expect(colors[0]).toBe("rgb(10, 10, 10)");
    } finally {
      act(() => root.unmount());
    }
  });

  it("clears every old image pixel on deletion even when text rows are clean", async () => {
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { load: () => Promise.resolve([]), ready: Promise.resolve() },
    });
    const fillRect = vi.fn();
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      measureText: () => ({
        width: 90,
        actualBoundingBoxAscent: 13,
        actualBoundingBoxDescent: 3,
      }),
      setTransform() {},
      fillRect,
      drawImage,
      fillText() {},
    } as unknown as CanvasRenderingContext2D);
    const visible = demoSnapshot();
    const removed = demoSnapshot();
    for (const snapshot of [visible, removed]) {
      Object.defineProperties(snapshot, {
        fullDamage: { value: false },
        cursorVisible: { value: false },
        cellWidth: { value: 9 },
        cellHeight: { value: 20 },
      });
      vi.spyOn(snapshot, "rowFlags").mockReturnValue(0);
    }
    Object.defineProperty(visible, "images", {
      value: [
        {
          id: 1,
          generation: "7",
          layer: 1,
          width: 1,
          height: 1,
          col: 0,
          row: 0,
          offsetX: 0,
          offsetY: 0,
          pixelWidth: 9,
          pixelHeight: 20,
          sourceX: 0,
          sourceY: 0,
          sourceWidth: 1,
          sourceHeight: 1,
        },
      ],
    });
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const images = new Map([["1:7", canvas]]);
    const root = createRoot(document.createElement("div"));
    try {
      await act(() =>
        Promise.resolve(
          root.render(<TerminalView snapshot={visible} images={images} />),
        ),
      );
      expect(drawImage).toHaveBeenCalledOnce();
      fillRect.mockClear();
      act(() => root.render(<TerminalView snapshot={removed} />));
      expect(drawImage).toHaveBeenCalledOnce();
      expect(fillRect).toHaveBeenCalledWith(0, 0, 432, 400);
    } finally {
      act(() => root.unmount());
    }
  });

  it("erases a hidden cursor even when Ghostty reports no dirty rows", async () => {
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { load: () => Promise.resolve([]), ready: Promise.resolve() },
    });
    const fillRect = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      measureText: () => ({
        width: 90,
        actualBoundingBoxAscent: 13,
        actualBoundingBoxDescent: 3,
      }),
      setTransform() {},
      fillRect,
      fillText() {},
    } as unknown as CanvasRenderingContext2D);
    const visible = demoSnapshot();
    const hidden = demoSnapshot();
    for (const snapshot of [visible, hidden]) {
      Object.defineProperties(snapshot, {
        fullDamage: { value: false },
        cursorVisible: { value: snapshot === visible },
        cursorY: { value: 19 },
      });
      vi.spyOn(snapshot, "rowFlags").mockReturnValue(0);
    }
    const root = createRoot(document.createElement("div"));
    try {
      await act(() =>
        Promise.resolve(
          root.render(<TerminalView snapshot={visible} theme="eink" />),
        ),
      );
      fillRect.mockClear();
      act(() => root.render(<TerminalView snapshot={hidden} theme="eink" />));
      expect(fillRect).toHaveBeenCalledTimes(1);
      expect(fillRect).toHaveBeenCalledWith(0, 380, 432, 20);
    } finally {
      act(() => root.unmount());
    }
  });

  it("reports a frame's dirty rows to the panel once", async () => {
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { load: () => Promise.resolve([]), ready: Promise.resolve() },
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      measureText: () => ({
        width: 90,
        actualBoundingBoxAscent: 13,
        actualBoundingBoxDescent: 3,
      }),
      setTransform() {},
      fillRect() {},
      fillText() {},
    } as unknown as CanvasRenderingContext2D);
    const [first, second] = [demoSnapshot(), demoSnapshot()];
    for (const snapshot of [first, second]) {
      Object.defineProperty(snapshot, "fullDamage", { value: false });
      vi.spyOn(snapshot, "rowFlags").mockImplementation((row) =>
        row === 2 ? ROW_DIRTY : 0,
      );
    }
    const report = vi.fn();
    const again = vi.fn();
    const root = createRoot(document.createElement("div"));
    const render = (snapshot: typeof first, onRefreshRegion: typeof report) =>
      act(() =>
        Promise.resolve(
          root.render(
            <TerminalView
              snapshot={snapshot}
              onRefreshRegion={onRefreshRegion}
            />,
          ),
        ),
      );
    try {
      await render(first, report);
      report.mockClear();
      await render(second, report);
      expect(report).toHaveBeenCalledOnce();
      await render(second, again);
      expect(again).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
    }
  });
});
