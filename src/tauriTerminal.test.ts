import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, it, vi } from "vitest";

import { tauriTerminal } from "./tauriTerminal";
import { makeKeyInput, NO_MODIFIERS } from "./terminal/terminalInput";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: vi.fn() }));
afterEach(() => {
  vi.mocked(invoke).mockReset();
});

it("binds a binary image read to its session and exact generation", async () => {
  const rgba = new ArrayBuffer(8);
  vi.mocked(invoke).mockResolvedValueOnce(rgba);
  const host = tauriTerminal(42, false);
  expect(await host.readImage!(7, "9007199254740993")).toBe(rgba);
  expect(invoke).toHaveBeenCalledWith("session_image", {
    sessionId: 42,
    imageId: 7,
    generation: "9007199254740993",
  });
});

it("keeps a mouse event behind the resize that defines its pixels", async () => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const commands: string[] = [];
  vi.mocked(invoke).mockImplementation((command) => {
    commands.push(command);
    return command === "session_resize" ? pending : Promise.resolve();
  });
  const controls = tauriTerminal(8, false).controls!;
  const resize = controls.resize({
    cols: 40,
    rows: 24,
    cellWidth: 18,
    cellHeight: 40,
  });
  const move = controls.mouse({
    action: "motion",
    button: null,
    x: 40,
    y: 30,
    anyButtonPressed: false,
    modifiers: NO_MODIFIERS,
  });
  await Promise.resolve();
  expect(commands).toEqual(["session_resize"]);
  release();
  await Promise.all([resize, move]);
  expect(commands).toEqual(["session_resize", "session_mouse"]);
});

it("sends input one call at a time, in order, and continues after a failure", async () => {
  const calls: { command: string; settle: (error?: Error) => void }[] = [];
  vi.mocked(invoke).mockImplementation(
    (command) =>
      new Promise((resolve, reject) => {
        calls.push({
          command,
          settle: (error) => (error ? reject(error) : resolve(undefined)),
        });
      }),
  );
  const commands = () => calls.map(({ command }) => command);
  const controls = tauriTerminal(7, false).controls!;

  const text = controls.text("a");
  const key = controls.key(makeKeyInput("enter"));
  const paste = controls.paste("b");
  await vi.waitFor(() => expect(commands()).toEqual(["session_text"]));

  calls[0]!.settle();
  await text;
  await vi.waitFor(() =>
    expect(commands()).toEqual(["session_text", "session_key"]),
  );

  calls[1]!.settle(new Error("closed"));
  await expect(key).rejects.toThrow("closed");
  await vi.waitFor(() =>
    expect(commands()).toEqual([
      "session_text",
      "session_key",
      "session_paste",
    ]),
  );
  calls[2]!.settle();
  await paste;
  expect(invoke).toHaveBeenLastCalledWith("session_paste", {
    sessionId: 7,
    text: "b",
  });
});
