/// <reference types="node" />

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { LiveVtSurface } from "./LiveVtSurface";
import { deriveLiveVtModel } from "./liveVtModel";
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

function renderSurface(snapshot: Snapshot, metrics = new RendererMetrics()) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const model = metrics.measure("derive", () => deriveLiveVtModel(snapshot));
  const frame = { model, readyAt: performance.now() };
  act(() => {
    root!.render(
      <LiveVtSurface
        frame={frame}
        cellWidth={10}
        cellHeight={20}
        metrics={metrics}
      />,
    );
  });
  return { container, frame, metrics };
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
    expect(cursor?.style.gridRow).toBe("5");

    const measured = metrics.snapshot();
    expect(measured.framesCommitted).toBe(1);
    expect(measured.cellsCommitted).toBe(32 * 8);
    expect(measured.runsCommitted).toBeGreaterThan(0);
    expect(measured.timings.derive.samples).toBe(1);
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

  it("refuses to render alternate-screen state as HTML", () => {
    const snapshot = loadPiSnapshot();
    Object.defineProperty(snapshot, "altScreen", { value: true });

    const { container } = renderSurface(snapshot);

    expect(container.querySelector('[role="grid"]')).toBeNull();
  });
});
