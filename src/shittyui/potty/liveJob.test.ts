// @vitest-environment node
import { it, expect, vi } from "vitest";
import { LiveJob, type Controller, type Delivery } from "./liveJob";
function setup() {
  let emit!: (event: Delivery) => void;
  let attach!: (controller: Controller) => void;
  const opened = new Promise<Controller>((resolve) => {
    attach = resolve;
  });
  const channel = {
    send: vi.fn(() => true),
    detach: vi.fn(() => Promise.resolve()),
  };
  const job = new LiveJob(
    "top",
    (_, receive) => {
      emit = receive;
      return opened;
    },
    vi.fn(),
  );
  return {
    job,
    channel,
    emit,
    connect: async () => {
      attach(channel);
      await opened;
    },
  };
}
it("sends a resize once and ignores input and stale frames after exit", async () => {
  const { job, channel, connect, emit } = setup();
  job.resize(90, 20);
  await connect();
  job.resize(90, 20);
  const listener = vi.fn();
  const unsubscribe = job.subscribe(listener);
  const snapshot = {
    cols: 90,
    rows: 20,
    isAltScreen: false,
    cursorVisible: false,
    cursorRow: 0,
    cursorCol: 0,
    cells: [],
  };
  emit({ type: "snapshot", sequence: 1, snapshot });
  emit({ type: "exit", exitCode: 7 });
  job.send({ type: "input", text: "q" });
  emit({ type: "snapshot", sequence: 2, snapshot });
  expect(await job.done).toMatchObject({ exitCode: 7 });
  expect(listener).toHaveBeenCalledOnce();
  expect(job.frame()?.sequence).toBe(1);
  expect(channel.send.mock.calls).toEqual([
    [{ type: "resize", cols: 90, rows: 20 }],
  ]);
  unsubscribe();
});
it("handles an early stop or a task exiting before the attachment resolves", async () => {
  const early = setup();
  early.job.send({ type: "input", text: "pending" });
  early.job.stop();
  await early.connect();
  expect(early.channel.send).toHaveBeenCalledOnce();
  expect(early.channel.send).toHaveBeenCalledWith({ type: "kill" });
  early.emit({ type: "error", message: "PTY closed" });
  expect(await early.job.done).toEqual({ error: "Stopped by user." });
  const quick = setup();
  quick.emit({ type: "exit", exitCode: 0 });
  await quick.connect();
  expect(quick.channel.detach).toHaveBeenCalledOnce();
  expect(await quick.job.done).toMatchObject({ exitCode: 0 });
});

it("orders early keystrokes after resize and waits for a guest exit or signal", async () => {
  const { job, channel, emit, connect } = setup();
  job.send({ type: "input", text: ":wq" });
  job.resize(80, 30);
  await connect();
  expect(channel.send.mock.calls).toEqual([
    [{ type: "resize", cols: 80, rows: 30 }],
    [{ type: "input", text: ":wq" }],
  ]);
  emit({ type: "signal", signal: 2 });
  expect(await job.done).toMatchObject({ exitCode: null, signal: 2 });
});
