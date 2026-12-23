// @vitest-environment node
import { describe, it, expect } from "vitest";
import { TaskFeed } from "./taskFeed";
import { historyMatches } from "./feedMemory";

const result = {
  stdout: "hello\n\n",
  stderr: "bad\n",
  exitCode: 9,
  signal: null,
  durationMs: 3,
};
const identity = { session: "guest", epoch: "one" };
describe("explicit host jobs", () => {
  it("ties output and exit to an explicit launch, preserving logical lines", () => {
    const feed = new TaskFeed(identity);
    const started = feed.start("printf hello");
    const id = started.items.at(-1)!.id;
    expect(started.items).toMatchObject([
      { phase: "running", exitStatus: null },
    ]);
    expect(() => feed.start("other")).toThrow();
    expect(() => feed.finish(id + 1, result)).toThrow();
    const view = feed.finish(id, result);
    expect(started.items[0]!.output).toEqual([]);
    expect(view.items).toMatchObject([
      {
        phase: "completed",
        id,
        exitStatus: 9,
        durationMs: 3,
        workingDirectory: null,
        output: ["hello", "", "stderr", "bad"],
      },
    ]);
    expect(historyMatches(view.items, "bad", "failed", new Set())).toHaveLength(
      1,
    );
    expect(() => feed.finish(id, result)).toThrow();
  });
  it("keeps a bounded history, and reports overflow, errors and signals honestly", () => {
    const feed = new TaskFeed(identity);
    for (let n = 0; n < 40; n++) {
      const active = feed.start("task " + n);
      feed.finish(active.items.at(-1)!.id, {
        ...result,
        stdout: "row\n".repeat(900),
        exitCode: 0,
      });
    }
    const last = feed.start("fail").items.at(-1)!;
    const snapshot = feed.finish(last.id, {
      ...result,
      exitCode: null,
      signal: 9,
    });
    expect(snapshot.items.length).toBeLessThanOrEqual(32);
    expect(snapshot.items.at(-1)).toMatchObject({
      output: ["hello", "", "stderr", "bad", "Stopped by signal 9"],
      exitStatus: null,
    });
    expect(snapshot.items[0]?.outputTruncated).toBe(true);
    const next = feed.start("timeout").items.at(-1)!;
    expect(
      feed.finish(next.id, { error: "Timed out" }).items.at(-1),
    ).toMatchObject({ exitStatus: null, output: ["Timed out"] });
  });
  it("keeps Unicode boundaries and marks truncated host errors", () => {
    const feed = new TaskFeed(identity);
    feed.start("diagnostic");
    const error = "💡" + "x".repeat(65533) + "\ny";
    const view = feed.finish(1, { error });
    expect(view.items[0]).toMatchObject({
      outputTruncated: true,
      output: ["x".repeat(65533), "y"],
      exitStatus: null,
    });
  });
  it("limits even a single unbroken output line and accepts the next job", () => {
    const feed = new TaskFeed(identity);
    feed.start("large output");
    const view = feed.finish(1, { ...result, stdout: "x".repeat(1_100_000) });
    expect(view.items[0]?.outputTruncated).toBe(true);
    expect(view.items[0]?.output[0]).toHaveLength(65536);
    expect(feed.start("next").items.at(-1)).toMatchObject({
      phase: "running",
      id: 2,
    });
  });
});
