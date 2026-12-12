import { it, expect, vi } from "vitest";
import { framePull } from "./framePull";

it("coalesces revisions during slow IPC and cancels pending paints", async () => {
  vi.useFakeTimers();
  try {
    let finish!: () => void;
    const run = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const pull = framePull(run, vi.fn());
    pull.request();
    pull.request();
    await vi.advanceTimersByTimeAsync(16);
    pull.request();
    pull.request();
    await vi.advanceTimersByTimeAsync(32);
    expect(run).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(16);
    expect(run).toHaveBeenCalledTimes(2);
    pull.request();
    pull.close();
    finish();
    await vi.advanceTimersByTimeAsync(32);
    expect(run).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
