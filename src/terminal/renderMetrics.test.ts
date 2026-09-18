import { describe, expect, it } from "vitest";

import { RendererMetrics, skippedFrameCount } from "./renderMetrics";

describe("renderer metrics", () => {
  it("counts revisions coalesced before the next decoded frame", () => {
    expect(skippedFrameCount(3, 7)).toBe(3);
    expect(skippedFrameCount(7, 7)).toBe(0);
    expect(skippedFrameCount(8, 7)).toBe(0);
  });

  it("records content-free frame counters and stage timings", () => {
    const metrics = new RendererMetrics();

    metrics.frameReceived(7);
    metrics.frameReceived(9);
    metrics.frameSkipped();
    metrics.frameCommitted({ revision: 9, cells: 256, runs: 42 });
    metrics.recordTiming("decode", 1.25);
    metrics.recordTiming("derive", 2.5);
    metrics.recordTiming("commit", 4);
    metrics.recordTiming("commit", 3);

    expect(metrics.snapshot()).toEqual({
      framesReceived: 2,
      framesCommitted: 1,
      framesSkipped: 1,
      lastReceivedRevision: 9,
      lastCommittedRevision: 9,
      cellsCommitted: 256,
      runsCommitted: 42,
      timings: {
        decode: { samples: 1, totalMs: 1.25, maxMs: 1.25 },
        derive: { samples: 1, totalMs: 2.5, maxMs: 2.5 },
        commit: { samples: 2, totalMs: 7, maxMs: 4 },
      },
    });
  });

  it("resets between terminal sessions", () => {
    const metrics = new RendererMetrics();
    metrics.frameReceived(1);
    metrics.frameCommitted({ revision: 1, cells: 80, runs: 4 });
    metrics.recordTiming("decode", 1);

    metrics.reset();

    expect(metrics.snapshot()).toEqual({
      framesReceived: 0,
      framesCommitted: 0,
      framesSkipped: 0,
      lastReceivedRevision: null,
      lastCommittedRevision: null,
      cellsCommitted: 0,
      runsCommitted: 0,
      timings: {
        decode: { samples: 0, totalMs: 0, maxMs: 0 },
        derive: { samples: 0, totalMs: 0, maxMs: 0 },
        commit: { samples: 0, totalMs: 0, maxMs: 0 },
      },
    });
  });

  it("measures an operation with an injectable monotonic clock", () => {
    const metrics = new RendererMetrics();
    const readings = [10, 12.75];

    const result = metrics.measure(
      "derive",
      () => "derived runs",
      () => readings.shift() ?? 0,
    );

    expect(result).toBe("derived runs");
    expect(metrics.snapshot().timings.derive).toEqual({
      samples: 1,
      totalMs: 2.75,
      maxMs: 2.75,
    });
  });

  it("rejects invalid counters instead of publishing misleading telemetry", () => {
    const metrics = new RendererMetrics();

    expect(() => metrics.frameReceived(-1)).toThrow(RangeError);
    expect(() => metrics.frameSkipped(0)).toThrow(RangeError);
    expect(() =>
      metrics.frameCommitted({ revision: 1, cells: -1, runs: 0 }),
    ).toThrow(RangeError);
    expect(() => metrics.recordTiming("decode", Number.NaN)).toThrow(
      RangeError,
    );
  });
});
