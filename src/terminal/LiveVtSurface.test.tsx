/// <reference types="node" />

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LiveVtSurface } from "./LiveVtSurface";
import { deriveLiveVtModel } from "./liveVtModel";
import type { TerminalTheme } from "./appearance";
import { RendererMetrics } from "./renderMetrics";
import { decodeSnapshot, type Snapshot } from "./snapshot";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function loadPiSnapshot(): Snapshot {
  const bytes = readFileSync(
    resolve(process.cwd(), "test-fixtures/vt/pi-regular.snapshot-v1.bin"),
  );
  return decodeSnapshot(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function renderSurface(
  snapshot: Snapshot,
  metrics = new RendererMetrics(),
  onFocusInput?: () => void,
  theme: TerminalTheme = "dark",
) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const model = metrics.measure("derive", () => deriveLiveVtModel(snapshot));
  const frame = {
    model,
    fullModel: metrics.measure("derive", () =>
      deriveLiveVtModel(snapshot, { fullScreen: true }),
    ),
    readyAt: performance.now(),
  };
  act(() => {
    root!.render(
      <LiveVtSurface
        frame={frame}
        cellWidth={10}
        cellHeight={20}
        metrics={metrics}
        onFocusInput={onFocusInput}
        theme={theme}
      />,
    );
  });
  return { container, frame, metrics };
}

function touch(
  type: string,
  init: { x?: number; y?: number; at?: number } = {},
): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "pointerType", { value: "touch" });
  Object.defineProperty(event, "clientX", { value: init.x ?? 0 });
  Object.defineProperty(event, "clientY", { value: init.y ?? 0 });
  Object.defineProperty(event, "timeStamp", { value: init.at ?? 0 });
  return event;
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
});

describe("live VT HTML surface", () => {
  it("renders grouped selectable runs and the terminal cursor", () => {
    const { container, metrics } = renderSurface(loadPiSnapshot());

    const grid = container.querySelector('[role="grid"]');
    expect(grid?.getAttribute("aria-rowcount")).toBe("8");
    expect(grid?.getAttribute("aria-colcount")).toBe("32");
    expect(grid?.textContent).toContain("Pi regular");
    expect(grid?.textContent).toContain("assistant: ready");
    expect(grid?.textContent).not.toContain("obsolete");
    expect(container.querySelectorAll("[data-vt-row]")).toHaveLength(8);
    expect(container.querySelectorAll("[data-vt-run]").length).toBeLessThan(
      32 * 8,
    );
    const heading = container.querySelector<HTMLElement>('[data-vt-run="0:0"]');
    expect(heading?.style.gridColumn).toBe("1 / span 10");
    expect(heading?.style.fontWeight).toBe("700");
    expect(
      container.querySelector<HTMLElement>('[data-vt-run="3:6"]')?.style
        .gridColumn,
    ).toBe("7 / span 2");
    expect(
      container.querySelector<HTMLElement>('[data-vt-run="5:0"]')?.style
        .fontStyle,
    ).toBe("italic");
    const cursor = container.querySelector<HTMLElement>("[data-vt-cursor]");
    expect(cursor?.dataset.vtCursor).toBe("block");
    expect(cursor?.style.gridColumn).toBe("8");
    const cursorRow = cursor?.closest<HTMLElement>("[data-vt-row]");
    expect(cursorRow?.style.display).toBe("grid");
    expect(cursorRow?.style.gridRow).toBe("5");
    expect(cursor?.style.gridRow).toBe("1");

    const measured = metrics.snapshot();
    expect(measured.framesCommitted).toBe(1);
    expect(measured.cellsCommitted).toBe(32 * 8);
    expect(measured.runsCommitted).toBeGreaterThan(0);
    expect(measured.timings.derive.samples).toBe(2);
    expect(measured.timings.commit.samples).toBe(1);
  });

  it("recomputes coordinate geometry when the measured PTY cell size changes", () => {
    const metrics = new RendererMetrics();
    const { container, frame } = renderSurface(loadPiSnapshot(), metrics);

    act(() => {
      root!.render(
        <LiveVtSurface
          frame={frame}
          cellWidth={8}
          cellHeight={18}
          metrics={metrics}
        />,
      );
    });

    const grid = container.querySelector<HTMLElement>('[role="grid"]');
    expect(grid?.style.width).toBe("256px");
    expect(grid?.style.gridTemplateRows).toBe("repeat(8, 18px)");
    expect(metrics.snapshot().framesCommitted).toBe(2);
  });

  it.each(["light", "eink"] as const)(
    "inverts the block cursor on the %s grid",
    (theme) => {
      const { container } = renderSurface(
        loadPiSnapshot(),
        new RendererMetrics(),
        undefined,
        theme,
      );
      const cursor = container.querySelector<HTMLElement>(
        '[data-vt-cursor="block"]',
      );
      expect(cursor?.style.backgroundColor).toBe("rgb(255, 255, 255)");
      expect(cursor?.style.mixBlendMode).toBe("difference");
    },
  );

  it("renders live VT output on white with dark text in E-ink mode", () => {
    const { container } = renderSurface(
      loadPiSnapshot(),
      new RendererMetrics(),
      undefined,
      "eink",
    );

    const grid = container.querySelector<HTMLElement>('[role="grid"]');
    const heading = grid?.querySelector<HTMLElement>('[data-vt-run="0:0"]');
    expect(grid?.style.backgroundColor).toBe("rgb(255, 255, 255)");
    expect(grid?.style.color).toBe("rgb(17, 17, 17)");
    expect(heading?.textContent).toContain("Pi regular");
    expect(heading?.style.fontWeight).toBe("700");
    expect(heading?.style.backgroundColor).toBe("rgb(255, 255, 255)");
  });

  it("focuses the terminal input only after a deliberate tap", () => {
    const onFocusInput = vi.fn<() => void>();
    const { container } = renderSurface(
      loadPiSnapshot(),
      new RendererMetrics(),
      onFocusInput,
    );
    const surface = container.querySelector(
      '[aria-label="Live terminal output"]',
    );

    act(() => {
      surface?.dispatchEvent(touch("pointerdown", { x: 20, y: 40, at: 100 }));
      surface?.dispatchEvent(touch("pointerup", { x: 22, y: 42, at: 180 }));
      surface?.dispatchEvent(touch("click", { x: 22, y: 42, at: 180 }));
    });

    expect(onFocusInput).toHaveBeenCalledOnce();
  });

  it("does not focus on pointerup before the tap settles into a click", () => {
    const onFocusInput = vi.fn<() => void>();
    const { container } = renderSurface(
      loadPiSnapshot(),
      new RendererMetrics(),
      onFocusInput,
    );
    const surface = container.querySelector(
      '[aria-label="Live terminal output"]',
    );

    act(() => {
      surface?.dispatchEvent(touch("pointerdown", { x: 20, y: 40, at: 100 }));
      surface?.dispatchEvent(touch("pointerup", { x: 20, y: 40, at: 150 }));
    });

    expect(onFocusInput).not.toHaveBeenCalled();
  });

  it("does not focus when a drag becomes a scroll", () => {
    const onFocusInput = vi.fn<() => void>();
    const { container } = renderSurface(
      loadPiSnapshot(),
      new RendererMetrics(),
      onFocusInput,
    );
    const surface = container.querySelector(
      '[aria-label="Live terminal output"]',
    );

    act(() => {
      surface?.dispatchEvent(touch("pointerdown", { x: 20, y: 40, at: 100 }));
      surface?.dispatchEvent(touch("pointerup", { x: 20, y: 160, at: 240 }));
      surface?.dispatchEvent(touch("click", { x: 20, y: 160, at: 240 }));
    });

    expect(onFocusInput).not.toHaveBeenCalled();
  });

  it("ignores a touch the browser cancels for scrolling", () => {
    const onFocusInput = vi.fn<() => void>();
    const { container } = renderSurface(
      loadPiSnapshot(),
      new RendererMetrics(),
      onFocusInput,
    );
    const surface = container.querySelector(
      '[aria-label="Live terminal output"]',
    );

    act(() => {
      surface?.dispatchEvent(touch("pointerdown", { x: 20, y: 40, at: 100 }));
      surface?.dispatchEvent(touch("pointercancel"));
      surface?.dispatchEvent(touch("pointerup", { x: 20, y: 40, at: 140 }));
      surface?.dispatchEvent(touch("click", { x: 20, y: 40, at: 140 }));
    });

    expect(onFocusInput).not.toHaveBeenCalled();
  });

  it("does not focus a long press", () => {
    const onFocusInput = vi.fn<() => void>();
    const { container } = renderSurface(
      loadPiSnapshot(),
      new RendererMetrics(),
      onFocusInput,
    );
    const surface = container.querySelector(
      '[aria-label="Live terminal output"]',
    );

    act(() => {
      surface?.dispatchEvent(touch("pointerdown", { x: 20, y: 40, at: 100 }));
      surface?.dispatchEvent(touch("pointerup", { x: 21, y: 41, at: 900 }));
      surface?.dispatchEvent(touch("click", { x: 21, y: 41, at: 900 }));
    });

    expect(onFocusInput).not.toHaveBeenCalled();
  });

  it("leaves alternate screens to the full grid outside the command card", () => {
    const snapshot = loadPiSnapshot();
    Object.defineProperty(snapshot, "altScreen", { value: true });

    const { container } = renderSurface(snapshot);

    expect(container.querySelector('[role="grid"]')).toBeNull();
  });
});
