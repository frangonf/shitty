import { describe, expect, it } from "vitest";

import {
  resolveTerminalPanel,
  resolveTerminalViewport,
} from "./viewportLayout";

describe("terminal panel freeze across the Android IME", () => {
  const base = {
    width: 420,
    height: 960,
    panelHeight: 780,
    keyboardCapable: true,
  };

  it("keeps the keyboard-closed panel height while the IME shrinks the viewport", () => {
    const closed = resolveTerminalPanel(null, base);
    const open = resolveTerminalPanel(closed, {
      ...base,
      height: 590,
      panelHeight: 410,
    });

    expect(open.panelHeight).toBe(780);
  });

  it("resumes measuring once the IME closes again", () => {
    const closed = resolveTerminalPanel(null, base);
    const open = resolveTerminalPanel(closed, {
      ...base,
      height: 590,
      panelHeight: 410,
    });
    const reopened = resolveTerminalPanel(open, base);

    expect(reopened.panelHeight).toBe(780);
  });

  it("adopts chrome changes that do not shrink the viewport", () => {
    const closed = resolveTerminalPanel(null, base);
    const compact = resolveTerminalPanel(closed, {
      ...base,
      panelHeight: 700,
    });

    expect(compact.panelHeight).toBe(700);
  });

  it("resets on rotation and on platforms without a soft keyboard", () => {
    const closed = resolveTerminalPanel(null, base);
    const rotated = resolveTerminalPanel(closed, {
      width: 900,
      height: 420,
      panelHeight: 300,
      keyboardCapable: true,
    });
    expect(rotated.panelHeight).toBe(300);

    const desktop = resolveTerminalPanel(closed, {
      ...base,
      height: 700,
      panelHeight: 520,
      keyboardCapable: false,
    });
    expect(desktop.panelHeight).toBe(520);
  });
});

describe("terminal viewport layout", () => {
  it("uses the visual viewport exposed above the Android IME", () => {
    expect(
      resolveTerminalViewport({ height: 480.4, offsetTop: 12.2 }, 800),
    ).toEqual({ height: 480, top: 12 });
  });

  it("falls back to the browser window when visual viewport is unavailable", () => {
    expect(resolveTerminalViewport(null, 800)).toEqual({ height: 800, top: 0 });
  });
});
