import { invoke } from "@tauri-apps/api/core";
import { useCallback, useState, useRef, type RefObject } from "react";
import type { ConversationFeedHandle } from "./ConversationFeed";
import type { TerminalInputHandle } from "./TerminalInputView";
import {
  liveEditingItem,
  planCommandReuse,
  planCompletionInsertion,
  type ShittyUiSnapshot,
} from "./semanticSnapshot";
import { shouldRevealLiveFeedForInput } from "./terminalViewMode";
import { splitModifiedText } from "./inputModifiers";
import {
  isPlainEnter,
  makeCharacterInput,
  makeKeyInput,
  NO_MODIFIERS,
  type KeyModifiers,
  type KeyInput,
  type MouseInput,
} from "./terminalInput";
import { copyTextToClipboard } from "./clipboard";
import { newlineInputForShittyUi } from "./shittyUiInput";

export function useTerminalActions(
  sessionId: number | null,
  feedPresented: boolean,
  uiSnapshotRef: RefObject<ShittyUiSnapshot | null>,
  setActionError: (message: string) => void,
) {
  const [keyModifiers, setKeyModifiers] = useState<KeyModifiers>(NO_MODIFIERS);
  const terminalInput = useRef<TerminalInputHandle | null>(null);
  const feed = useRef<ConversationFeedHandle | null>(null);
  const sendKey = useCallback(
    (input: KeyInput): void => {
      if (sessionId === null) return;
      if (shouldRevealLiveFeedForInput(feedPresented)) {
        feed.current?.revealLive();
      }
      void invoke("session_key", { sessionId, input }).catch((error) =>
        setActionError(String(error)),
      );
    },
    [feedPresented, sessionId, setActionError],
  );

  const sendInputNewline = useCallback((): void => {
    setKeyModifiers(NO_MODIFIERS);
    const input = makeKeyInput("enter", keyModifiers);
    sendKey(
      isPlainEnter(input)
        ? newlineInputForShittyUi(feedPresented, uiSnapshotRef.current)
        : input,
    );
  }, [feedPresented, keyModifiers, sendKey, uiSnapshotRef]);

  const moving = useRef(false);
  const moveCursor = async (delta: number) => {
    const editing = liveEditingItem(uiSnapshotRef.current);
    if (
      !editing ||
      sessionId === null ||
      moving.current ||
      !Number.isSafeInteger(delta)
    )
      return;
    if (Math.abs(delta) > 256) {
      setActionError(
        "Tap closer to the cursor to move at most 256 characters.",
      );
      return;
    }
    moving.current = true;
    terminalInput.current?.reset();
    const input = makeKeyInput(delta < 0 ? "arrowLeft" : "arrowRight");
    try {
      for (let i = 0; i < Math.abs(delta); i++) {
        const current = liveEditingItem(uiSnapshotRef.current);
        if (
          !terminalInput.current ||
          current?.id !== editing.id ||
          current.command !== editing.command
        )
          break;
        await invoke("session_key", { sessionId, input });
      }
    } catch (error) {
      setActionError(String(error));
    } finally {
      moving.current = false;
    }
  };

  const submitCommand = useCallback((): void => {
    terminalInput.current?.reset();
    sendKey(makeKeyInput("enter"));
  }, [sendKey]);

  const stopCommand = useCallback((): void => {
    terminalInput.current?.reset();
    sendKey(makeCharacterInput("c", { control: true }));
  }, [sendKey]);

  const sendPlainText = useCallback(
    (text: string): void => {
      if (sessionId === null || text === "") return;
      if (shouldRevealLiveFeedForInput(feedPresented)) {
        feed.current?.revealLive();
      }
      void invoke("session_text", { sessionId, text }).catch((error) =>
        setActionError(String(error)),
      );
    },
    [feedPresented, sessionId, setActionError],
  );

  const toggleKeyModifier = useCallback(
    (modifier: "control" | "alt" | "shift"): void => {
      // Arming a modifier only makes sense with the IME open, and Android drops
      // the keyboard when focus drifts: keep the sink focused so the next typed
      // character can pick the modifier up.
      if (!keyModifiers[modifier]) terminalInput.current?.focus();
      setKeyModifiers((current) => ({
        ...current,
        [modifier]: !current[modifier],
      }));
    },
    [keyModifiers],
  );

  const clearKeyModifiers = useCallback((): void => {
    setKeyModifiers(NO_MODIFIERS);
  }, []);

  const sendText = useCallback(
    (text: string): void => {
      if (sessionId === null || text === "") return;
      const armed =
        keyModifiers.control || keyModifiers.alt || keyModifiers.shift;
      if (armed) {
        setKeyModifiers(NO_MODIFIERS);
        const { key, rest } = splitModifiedText(text, keyModifiers);
        if (key !== null) {
          sendKey(makeCharacterInput(key, keyModifiers));
        }
        if (rest !== "") sendPlainText(rest);
        return;
      }
      sendPlainText(text);
    },
    [keyModifiers, sendKey, sendPlainText, sessionId],
  );

  const sendPaste = useCallback(
    (text: string): void => {
      if (sessionId === null || text === "") return;
      if (shouldRevealLiveFeedForInput(feedPresented)) {
        feed.current?.revealLive();
      }
      void invoke("session_paste", { sessionId, text }).catch((error) =>
        setActionError(String(error)),
      );
    },
    [feedPresented, sessionId, setActionError],
  );

  const copy = useCallback(
    (text: string): void => {
      void copyTextToClipboard(text).catch((error) =>
        setActionError(String(error)),
      );
    },
    [setActionError],
  );

  // Reuse pastes a historical command into the live zsh buffer without
  // executing it. An existing draft is replaced in place; zsh keeps the killed
  // draft in its kill ring, so Ctrl-Y can restore it. Enter is never sent.
  const reuseCommand = useCallback(
    (command: string): void => {
      if (sessionId === null || command === "") return;
      const plan = planCommandReuse(
        liveEditingItem(uiSnapshotRef.current),
        command,
      );
      if (!plan) return;
      feed.current?.revealLive();
      terminalInput.current?.focus();
      void invoke("session_reuse_command", {
        sessionId,
        text: plan.command,
        clearDraft: plan.clearDraft,
      }).catch((error) => setActionError(String(error)));
    },
    [sessionId, uiSnapshotRef, setActionError],
  );

  const insertCompletion = useCallback(
    (candidate: string): void => {
      const plan = planCompletionInsertion(
        liveEditingItem(uiSnapshotRef.current),
        candidate,
      );
      if (sessionId === null || plan === null) return;
      feed.current?.revealLive();
      const paste = (): Promise<void> =>
        invoke("session_paste", { sessionId, text: plan.text });
      const insert = plan.clearWord
        ? invoke("session_key", {
            sessionId,
            input: makeCharacterInput("w", { control: true }),
          }).then(paste)
        : paste();
      void insert.catch((error) => setActionError(String(error)));
    },
    [sessionId, uiSnapshotRef, setActionError],
  );

  const sendMouse = useCallback(
    (input: MouseInput): void => {
      terminalInput.current?.reset();
      if (sessionId === null) return;
      void invoke("session_mouse", { sessionId, input }).catch((error) =>
        setActionError(String(error)),
      );
    },
    [sessionId, setActionError],
  );

  const scrollTerminal = useCallback(
    (deltaRows: number): void => {
      if (sessionId === null || deltaRows === 0) return;
      void invoke("session_scroll", {
        sessionId,
        deltaRows,
      }).catch((error) => setActionError(String(error)));
    },
    [sessionId, setActionError],
  );

  const scrollTerminalToBottom = useCallback((): void => {
    if (sessionId === null) return;
    void invoke("session_scroll_bottom", { sessionId }).catch((error) =>
      setActionError(String(error)),
    );
  }, [sessionId, setActionError]);

  const sendBarKey = (input: KeyInput) => {
    terminalInput.current?.reset();
    if (feedPresented && isPlainEnter(input)) sendInputNewline();
    else sendKey(input);
  };
  return {
    terminalInput,
    feed,
    keyModifiers,
    sendKey,
    sendBarKey,
    sendInputNewline,
    submitCommand,
    moveCursor,
    stopCommand,
    toggleKeyModifier,
    clearKeyModifiers,
    sendText,
    sendPaste,
    copy,
    reuseCommand,
    insertCompletion,
    sendMouse,
    scrollTerminal,
    scrollTerminalToBottom,
  };
}
