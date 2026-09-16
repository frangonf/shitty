import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TerminalView } from "./TerminalView";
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
});
