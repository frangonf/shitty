import { invoke } from "@tauri-apps/api/core";
import { act, createRef, useImperativeHandle } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useBooxRefresh, useCleanDisplayRefresh } from "./booxRefresh";
import type { RefreshFrame } from "./cleanRefresh";
import { ROW_DIRTY } from "./snapshot";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: ReturnType<typeof createRoot>;
const reports = createRef<ReturnType<typeof useBooxRefresh>>();

function Trial({ fast, regional }: { fast: boolean; regional: boolean }) {
  const refresh = useBooxRefresh(fast, regional);
  useImperativeHandle(reports, () => refresh, [refresh]);
  return null;
}

beforeEach(() => {
  root = createRoot(document.createElement("div"));
  vi.mocked(invoke).mockClear();
  vi.mocked(invoke).mockResolvedValue(undefined);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("reports scroll activity at intervals and leaves regional refresh off", () => {
  act(() => root.render(<Trial fast regional={false} />));
  expect(reports.current?.reportRegion).toBeUndefined();
  reports.current?.reportScroll?.();
  reports.current?.reportScroll?.();
  expect(invoke).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(100);
  reports.current?.reportScroll?.();
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["update_display", { update: { kind: "scroll" } }],
    ["update_display", { update: { kind: "scroll" } }],
  ]);
});

it("clips and combines dirty regions in native pixels and drops pending work on opt-out", () => {
  vi.stubGlobal("innerWidth", 360);
  vi.stubGlobal("innerHeight", 640);
  vi.stubGlobal("devicePixelRatio", 2);
  act(() => root.render(<Trial fast={false} regional />));
  expect(reports.current?.reportScroll).toBeUndefined();
  reports.current?.reportRegion?.({
    left: -10,
    top: 12.25,
    right: 90,
    bottom: 30,
  });
  reports.current?.reportRegion?.({
    left: 36,
    top: 26,
    right: 366,
    bottom: 40.25,
  });
  reports.current?.reportRegion?.({
    left: 0,
    top: 800,
    right: 85,
    bottom: 820,
  });
  vi.advanceTimersByTime(100);
  expect(vi.mocked(invoke).mock.calls).toEqual([
    [
      "update_display",
      { update: { kind: "region", left: 0, top: 24, right: 720, bottom: 81 } },
    ],
  ]);

  reports.current?.reportRegion?.({ left: 0, top: 12, right: 80, bottom: 32 });
  act(() => root.render(<Trial fast={false} regional={false} />));
  vi.advanceTimersByTime(100);
  expect(reports.current?.reportRegion).toBeUndefined();
  expect(invoke).toHaveBeenCalledTimes(1);
});

it("sends one clean refresh after paint and cancels pending work when disabled", () => {
  vi.useFakeTimers({
    toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
  });
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const primary = {
    altScreen: false,
    atBottom: true,
    cols: 80,
    rows: 24,
    fullDamage: false,
    rowFlags: () => 0,
  };
  const alternate = { ...primary, altScreen: true };
  function CleanTrial({
    enabled,
    frame,
  }: {
    enabled: boolean;
    frame: RefreshFrame;
  }) {
    useCleanDisplayRefresh(enabled, frame, null);
    return null;
  }
  const render = (frame: RefreshFrame, enabled = true) =>
    act(() => root.render(<CleanTrial enabled={enabled} frame={frame} />));

  render(alternate);
  render(primary);
  vi.advanceTimersToNextFrame();
  expect(invoke).not.toHaveBeenCalled();
  render({ ...primary });
  vi.advanceTimersToNextFrame();
  expect(vi.mocked(invoke).mock.calls).toEqual([["refresh_display"]]);

  render(alternate);
  render(primary);
  render(primary, false);
  vi.advanceTimersByTime(100);
  expect(invoke).toHaveBeenCalledTimes(1);
  vi.restoreAllMocks();
});

it("requests a single clean refresh once a large alternate-screen redraw settles", () => {
  vi.useFakeTimers({
    toFake: [
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "setTimeout",
      "clearTimeout",
    ],
  });
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const alternate: RefreshFrame = {
    altScreen: true,
    atBottom: true,
    cols: 80,
    rows: 24,
    fullDamage: false,
    rowFlags: (row) => (row === 0 ? ROW_DIRTY : 0),
  };
  function Trial({ frame }: { frame: RefreshFrame }) {
    useCleanDisplayRefresh(true, frame, null);
    return null;
  }
  act(() => root.render(<Trial frame={alternate} />));
  vi.advanceTimersByTime(1000);
  expect(invoke).not.toHaveBeenCalled();

  act(() => root.render(<Trial frame={{ ...alternate, fullDamage: true }} />));
  vi.advanceTimersByTime(100);
  act(() => root.render(<Trial frame={{ ...alternate }} />));
  vi.advanceTimersByTime(100);
  expect(invoke).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["update_display", { update: { kind: "clean" } }],
  ]);

  act(() =>
    root.render(<Trial frame={{ ...alternate, cols: 85, fullDamage: true }} />),
  );
  vi.advanceTimersByTime(1000);
  expect(invoke).toHaveBeenCalledTimes(1);
  vi.restoreAllMocks();
});
