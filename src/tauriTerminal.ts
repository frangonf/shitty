import { SHITTY_UI_PREVIEW } from "./terminal/rendererFlags";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { decodeSnapshot, demoSnapshot } from "./terminal/snapshot";
import type { TerminalHost } from "./terminal/terminalHost";

export function tauriTerminal(
  sessionId: number,
  withFeed: boolean,
): TerminalHost {
  const host: TerminalHost = {
    async readFrame(metrics) {
      const bytes = await invoke<ArrayBuffer>("session_frame", { sessionId });
      return metrics.measure("decode", () => decodeSnapshot(bytes));
    },
    controls: {
      key: (input) => invoke("session_key", { sessionId, input }),
      text: (text) => invoke("session_text", { sessionId, text }),
      paste: (text) => invoke("session_paste", { sessionId, text }),
      reuseCommand: (text, clearDraft) =>
        invoke("session_reuse_command", { sessionId, text, clearDraft }),
      mouse: (input) => invoke("session_mouse", { sessionId, input }),
      scroll: (deltaRows) => invoke("session_scroll", { sessionId, deltaRows }),
      scrollBottom: () => invoke("session_scroll_bottom", { sessionId }),
      resize: (dimensions) =>
        invoke("session_resize", { sessionId, ...dimensions }),
      focus: (focused) => invoke("session_focus", { sessionId, focused }),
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
