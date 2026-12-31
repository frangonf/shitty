import { liveEditingItem, type ShittyUiSnapshot } from "@shittyui/core";
import { makeKeyInput, type KeyInput } from "./terminalInput";

/**
 * Gboard exposes one newline action for both the shell composer and running
 * terminal applications. Only the shell composer needs the private zle
 * Alt+Enter binding; applications such as regular-mode Pi must receive Enter.
 */
export function newlineInputForShittyUi(
  feedPresented: boolean,
  snapshot: ShittyUiSnapshot | null,
  input = makeKeyInput("enter"),
): KeyInput {
  const editingShellCommand =
    feedPresented && liveEditingItem(snapshot) !== null;
  return editingShellCommand
    ? makeKeyInput("enter", { ...input.modifiers, alt: true }, input.action)
    : input;
}
