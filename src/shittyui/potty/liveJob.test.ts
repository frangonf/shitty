// @vitest-environment node
import { it, expect, vi } from "vitest";
import type {
  CommandEvent,
  CommandResult,
  CommandShell,
} from "@potty/session/guest";
import { TaskFeed } from "@shittyui/core";
import { LiveJob } from "./liveJob";

const result: CommandResult = {
  source: "shell",
  id: "job",
  outcome: "succeeded",
  exitCode: 0,
  cwd: "/tmp",
  durationMs: 1.75,
  output: { kind: "text", scope: "pty", text: "hello", truncated: true },
};
function setup(capture = false) {
  let listener!: (event: CommandEvent) => void;
  let finish!: (result: CommandResult) => void;
  const off = vi.fn();
  const notice = vi.fn();
  const terminal = {
    sessionId: "shell",
    commandId: "",
    readOnly: false,
    send: vi.fn(() => true),
    subscribe: vi.fn(() => vi.fn()),
  };
  const shell = {
    terminal,
    run: vi.fn(
      () =>
        new Promise<CommandResult>((resolve) => {
          finish = resolve;
        }),
    ),
    onCommand: (receive) => {
      listener = receive;
      return off;
    },
    interrupt: vi.fn(() => true),
    dispose: vi.fn(() => Promise.resolve()),
  } satisfies CommandShell;
  const job = new LiveJob(shell, "echo hello", capture, notice);
  const start = () => {
    terminal.commandId = "job";
    listener({ type: "started", id: "job", source: "shell" });
  };
  return { job, shell, terminal, notice, start, finish, off };
}

it("only accepts input and interrupts for the started command and never replays input", async () => {
  const { job, shell, terminal, notice, start, finish, off } = setup();
  const input = { type: "input" as const, text: "q" };
  expect(job.send(input)).toBe(false);
  job.interrupt();
  expect(shell.interrupt).not.toHaveBeenCalled();
  start();
  expect(terminal.send).not.toHaveBeenCalled();
  terminal.send.mockReturnValueOnce(false);
  expect(job.send(input)).toBe(false);
  expect(notice).toHaveBeenLastCalledWith("Terminal input was not accepted.");
  expect(job.send(input)).toBe(true);
  job.interrupt();
  expect(shell.interrupt).toHaveBeenCalledOnce();
  terminal.commandId = "other";
  expect(job.send(input)).toBe(false);
  job.interrupt();
  finish({ ...result, output: { kind: "unavailable", reason: "disabled" } });
  expect((await job.done).note?.message).toContain("off");
  job.stop();
  expect(shell.dispose).not.toHaveBeenCalled();
  expect(job.send({ type: "resize", cols: 80, rows: 24 })).toBe(false);
  expect(shell.run).toHaveBeenCalledWith("echo hello", undefined);
  expect(off).toHaveBeenCalledOnce();
  expect(terminal.send).toHaveBeenCalledTimes(2);
  expect(shell.interrupt).toHaveBeenCalledOnce();
});

it("passes captured text, truncation and integer timing to the reader", async () => {
  const { job, shell, start, finish } = setup(true);
  start();
  finish(result);
  expect(shell.run).toHaveBeenCalledWith("echo hello", { capture: true });
  const done = await job.done;
  expect(done.cwd).toBe("/tmp");
  expect(done.note).toBeUndefined();
  const feed = new TaskFeed({ session: "guest", epoch: "one" });
  feed.start("echo hello");
  expect(feed.finish(1, done.task).items[0]).toMatchObject({
    durationMs: 2,
    output: ["hello"],
    outputTruncated: true,
    exitStatus: 0,
  });
  expect(feed.start("pwd", done.cwd).items).toHaveLength(2);
});

it("distinguishes no output, control sequences and multiple writers", async () => {
  for (const [output, message] of [
    [{ kind: "text", scope: "pty", text: "", truncated: false }, "No output."],
    [{ kind: "unavailable", reason: "nonlinear" }, "plain text"],
    [{ kind: "unavailable", reason: "ambiguous" }, "multiple writers"],
  ] as const) {
    const { job, start, finish } = setup(true);
    start();
    finish({ ...result, output });
    const done = await job.done;
    expect(done.task).toMatchObject({ stdout: "", exitCode: 0 });
    expect(done.note?.message).toContain(message);
  }
});

it("ends the guest on an unknown or mismatched completion without attributing output", async () => {
  for (const completed of [
    { ...result, id: "wrong" },
    {
      id: "job",
      source: "unknown",
      outcome: "unknown",
      cwd: null,
      exitCode: null,
      durationMs: 3,
      output: { kind: "unavailable", reason: "unknown" },
    },
  ] as const) {
    const { job, shell, start, finish } = setup(true);
    start();
    finish(completed);
    expect(await job.done).toMatchObject({
      ended: true,
      note: { status: "Outcome unknown" },
      task: { error: "" },
    });
    expect(shell.run).toHaveBeenCalledOnce();
    expect(shell.dispose).toHaveBeenCalledOnce();
  }
});
