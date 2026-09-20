import { liveEditingItem, type ShittyUiSnapshot } from "./semanticSnapshot";
import { makeKeyInput, type KeyInput } from "./terminalInput";

/**
 * Gboard exposes one newline action for both the shell composer and running
 * terminal applications. Only the shell composer needs the private zle
 * Alt+Enter binding; applications such as regular-mode Pi must receive Enter.
 */
export function newlineInputForShittyUi(
  feedPresented: boolean,
  snapshot: ShittyUiSnapshot | null,
): KeyInput {
  const editingShellCommand =
    feedPresented && liveEditingItem(snapshot) !== null;
  return makeKeyInput("enter", editingShellCommand ? { alt: true } : undefined);
}
