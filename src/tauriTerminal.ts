import { SHITTY_UI_PREVIEW } from "./terminal/rendererFlags";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { decodeSnapshot, demoSnapshot } from "./terminal/snapshot";
import type { TerminalHost } from "./terminal/terminalHost";

export function setTerminalGraphics(sessionId: number, enabled: boolean) {
  return invoke<void>("session_graphics", { sessionId, enabled });
}

export function tauriTerminal(
  sessionId: number,
  withFeed: boolean,
): TerminalHost {
  // Tauri runs async commands concurrently, so overlapping calls can swap keys.
  let lastInput: Promise<unknown> = Promise.resolve();
  const send = (command: string, args: Record<string, unknown>) => {
    const sent = lastInput.then(() =>
      invoke<void>(command, { sessionId, ...args }),
    );
    lastInput = sent.catch(() => undefined);
    return sent;
  };
  const host: TerminalHost = {
    readImage: (imageId, generation) =>
      invoke<ArrayBuffer>("session_image", { sessionId, imageId, generation }),
    async readFrame(metrics) {
      const bytes = await invoke<ArrayBuffer>("session_frame", { sessionId });
      return metrics.measure("decode", () => decodeSnapshot(bytes));
    },
    controls: {
      key: (input) => send("session_key", { input }),
      text: (text) => send("session_text", { text }),
      paste: (text) => send("session_paste", { text }),
      reuseCommand: (text, clearDraft) =>
        send("session_reuse_command", { text, clearDraft }),
      mouse: (input) => send("session_mouse", { input }),
      scroll: (deltaRows) => invoke("session_scroll", { sessionId, deltaRows }),
      scrollBottom: () => invoke("session_scroll_bottom", { sessionId }),
      resize: (dimensions) => send("session_resize", { ...dimensions }),
      focus: (focused) => send("session_focus", { focused }),
      display: (display) => send("session_display", { display }),
    },
  };
  if (SHITTY_UI_PREVIEW && withFeed) {
    host.readFeed = (after) =>
      invoke("session_ui_snapshot", { sessionId, after });
    if (/Android/i.test(navigator.userAgent)) {
      host.shareResult = (text) => invoke("share_result", { text });
    }
  }
  return host;
}

export const demoTerminal: TerminalHost = {
  async readFrame() {
    if (!isTauri()) return demoSnapshot();
    return invoke<ArrayBuffer>("demo_snapshot")
      .then(decodeSnapshot)
      .catch(demoSnapshot);
  },
};
