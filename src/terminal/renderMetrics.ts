export type RendererStage = "decode" | "derive" | "commit";

export interface RendererCommitCounts {
  revision: number;
  cells: number;
  runs: number;
}

export interface RendererTimingSummary {
  samples: number;
  totalMs: number;
  maxMs: number;
}

export interface RendererMetricsSnapshot {
  framesReceived: number;
  framesCommitted: number;
  framesSkipped: number;
  lastReceivedRevision: number | null;
  lastCommittedRevision: number | null;
  cellsCommitted: number;
  runsCommitted: number;
  timings: Record<RendererStage, RendererTimingSummary>;
}

function emptyTiming(): RendererTimingSummary {
  return { samples: 0, totalMs: 0, maxMs: 0 };
}

function requireCount(name: string, value: number, allowZero = true): void {
  if (
    !Number.isSafeInteger(value) ||
    value < 0 ||
    (!allowZero && value === 0)
  ) {
    throw new RangeError(
      `${name} must be a ${allowZero ? "non-negative" : "positive"} integer`,
    );
  }
}

/** Content-free counters and timings for the live terminal renderer. */
export class RendererMetrics {
  #framesReceived = 0;
  #framesCommitted = 0;
  #framesSkipped = 0;
  #lastReceivedRevision: number | null = null;
  #lastCommittedRevision: number | null = null;
  #cellsCommitted = 0;
  #runsCommitted = 0;
  readonly #timings: Record<RendererStage, RendererTimingSummary> = {
    decode: emptyTiming(),
    derive: emptyTiming(),
    commit: emptyTiming(),
  };

  frameReceived(revision: number): void {
    requireCount("revision", revision);
    this.#framesReceived += 1;
    this.#lastReceivedRevision = revision;
  }

  frameSkipped(count = 1): void {
    requireCount("skipped frame count", count, false);
    this.#framesSkipped += count;
  }

  frameCommitted({ revision, cells, runs }: RendererCommitCounts): void {
    requireCount("revision", revision);
    requireCount("cell count", cells);
    requireCount("run count", runs);
    this.#framesCommitted += 1;
    this.#lastCommittedRevision = revision;
    this.#cellsCommitted += cells;
    this.#runsCommitted += runs;
  }

  recordTiming(stage: RendererStage, durationMs: number): void {
    if (!Number.isFinite(durationMs) || durationMs < 0) {
      throw new RangeError("renderer duration must be finite and non-negative");
    }
    const timing = this.#timings[stage];
    timing.samples += 1;
    timing.totalMs += durationMs;
    timing.maxMs = Math.max(timing.maxMs, durationMs);
  }

  measure<T>(
    stage: RendererStage,
    operation: () => T,
    now: () => number = () => performance.now(),
  ): T {
    const started = now();
    try {
      return operation();
    } finally {
      this.recordTiming(stage, now() - started);
    }
  }

  snapshot(): RendererMetricsSnapshot {
    return {
      framesReceived: this.#framesReceived,
      framesCommitted: this.#framesCommitted,
      framesSkipped: this.#framesSkipped,
      lastReceivedRevision: this.#lastReceivedRevision,
      lastCommittedRevision: this.#lastCommittedRevision,
      cellsCommitted: this.#cellsCommitted,
      runsCommitted: this.#runsCommitted,
      timings: {
        decode: { ...this.#timings.decode },
        derive: { ...this.#timings.derive },
        commit: { ...this.#timings.commit },
      },
    };
  }
}
