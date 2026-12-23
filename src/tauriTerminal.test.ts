import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";

import { tauriTerminal } from "./tauriTerminal";
import { makeKeyInput } from "./terminal/terminalInput";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: vi.fn() }));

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
