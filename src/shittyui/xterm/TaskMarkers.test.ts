// @vitest-environment node
import { it, expect, vi } from "vitest";
import { Terminal } from "@xterm/xterm";
import { TaskMarkers } from "./TaskMarkers";

function mount(scrollback = 100) {
  const terminal = new Terminal({ cols: 40, rows: 4, scrollback });
  const input = vi.fn();
  terminal.onData(input);
  const addon = new TaskMarkers({ session: "independent", epoch: "one" });
  terminal.loadAddon(addon);
  const write = (text: string) =>
    new Promise<void>((resolve) => terminal.write(text, resolve));
  return { terminal, input, addon, write };
}

const failure = {
  stdout: "retained output\n",
  stderr: "",
  exitCode: 7,
  durationMs: 3,
  signal: null,
};

it("reveals a job without sending input or reconstructing output from the grid", async () => {
  const { terminal, input, addon, write } = mount();
  try {
    await write("before\r\n");
    const running = addon.start("test");
    const id = running.items[0]!.id;
    await write("screen only\r\n".repeat(12));
    const result = addon.finish(id, failure);
    expect(result.items[0]?.output).toEqual(["retained output"]);
    expect(terminal.buffer.active.viewportY).toBeGreaterThan(1);
    expect(addon.reveal(id)).toBe(true);
    expect(terminal.buffer.active.viewportY).toBe(1);
    await write("\x1b[?1049h");
    expect(addon.reveal(id)).toBe(false);
    const alt = addon.start("in alternate").items.at(-1)!.id;
    addon.finish(alt, failure);
    await write("\x1b[?1049l");
    expect(addon.reveal(alt)).toBe(false);
    expect(addon.reveal(id)).toBe(true);
    expect(input).not.toHaveBeenCalled();
  } finally {
    terminal.dispose();
  }
  expect(addon.reveal(1)).toBe(false);
  expect(() => addon.start("stale")).toThrow();
});

it("drops trimmed points and releases markers when semantic history expires", async () => {
  const { terminal, addon, write } = mount(5);
  try {
    const id = addon.start("one").items[0]!.id;
    const snapshot = addon.finish(id, failure);
    await write("evict\r\n".repeat(16));
    expect(addon.reveal(id)).toBe(false);
    expect(snapshot.items[0]!.output).toEqual(["retained output"]);
    for (let i = 0; i < 33; i++) {
      const current = addon.start("check").items.at(-1)!.id;
      addon.finish(current, failure);
    }
    expect(addon.reveal(2)).toBe(false);
    expect(addon.reveal(34)).toBe(true);
    addon.dispose();
    expect(addon.reveal(34)).toBe(false);
  } finally {
    terminal.dispose();
  }
});
