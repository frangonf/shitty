import type { TerminalControls } from "./terminalHost";
import { useCallback, useState, useRef, type RefObject } from "react";
import type { ConversationFeedHandle } from "./ConversationFeed";
import type { TerminalInputHandle } from "./TerminalInputView";
import {
  liveEditingItem,
  planCommandReuse,
  planCompletionInsertion,
  type ShittyUiSnapshot,
} from "@shittyui/core";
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
import { newlineInputForShittyUi } from "./shittyUiInput";

export function useTerminalActions(
  controls: TerminalControls | null,
  feedPresented: boolean,
  uiSnapshotRef: RefObject<ShittyUiSnapshot | null>,
  setActionError: (message: string) => void,
) {
  const [keyModifiers, setKeyModifiers] = useState<KeyModifiers>(NO_MODIFIERS);
  const terminalInput = useRef<TerminalInputHandle | null>(null);
  const feed = useRef<ConversationFeedHandle | null>(null);
  const sendKey = useCallback(
    (input: KeyInput): void => {
      if (controls === null) return;
      if (shouldRevealLiveFeedForInput(feedPresented)) {
        feed.current?.revealLive();
      }
      void controls.key(input).catch((error) => setActionError(String(error)));
    },
    [feedPresented, controls, setActionError],
  );

  const sendInputNewline = useCallback(
    (input = makeKeyInput("enter", keyModifiers, "tap")): void => {
      if (input.action !== "release") setKeyModifiers(NO_MODIFIERS);
      sendKey(
        isPlainEnter(input)
          ? newlineInputForShittyUi(feedPresented, uiSnapshotRef.current, input)
          : input,
      );
    },
    [feedPresented, keyModifiers, sendKey, uiSnapshotRef],
  );

  const moving = useRef(false);
  const moveCursor = async (delta: number) => {
    const editing = liveEditingItem(uiSnapshotRef.current);
    if (
      !editing ||
      controls === null ||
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
        await controls.key(input);
      }
    } catch (error) {
      setActionError(String(error));
    } finally {
      moving.current = false;
    }
  };

  const submitCommand = useCallback((): void => {
    terminalInput.current?.reset();
    sendKey(makeKeyInput("enter", {}, "tap"));
  }, [sendKey]);

  const stopCommand = useCallback((): void => {
    terminalInput.current?.reset();
    sendKey(makeCharacterInput("c", { control: true }, "tap"));
  }, [sendKey]);

  const sendPlainText = useCallback(
    (text: string): void => {
      if (controls === null || text === "") return;
      if (shouldRevealLiveFeedForInput(feedPresented)) {
        feed.current?.revealLive();
      }
      void controls.text(text).catch((error) => setActionError(String(error)));
    },
    [feedPresented, controls, setActionError],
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
      if (controls === null || text === "") return;
      const armed =
        keyModifiers.control || keyModifiers.alt || keyModifiers.shift;
      if (armed) {
        setKeyModifiers(NO_MODIFIERS);
        const { key, rest } = splitModifiedText(text, keyModifiers);
        if (key !== null) {
          sendKey(makeCharacterInput(key, keyModifiers, "tap"));
        }
        if (rest !== "") sendPlainText(rest);
        return;
      }
      sendPlainText(text);
    },
    [keyModifiers, sendKey, sendPlainText, controls],
  );

  const sendPaste = useCallback(
    (text: string): void => {
      if (controls === null || text === "") return;
      if (shouldRevealLiveFeedForInput(feedPresented)) {
        feed.current?.revealLive();
      }
      void controls.paste(text).catch((error) => setActionError(String(error)));
    },
    [feedPresented, controls, setActionError],
  );

  // Reuse pastes a historical command into the live zsh buffer without
  // executing it. An existing draft is replaced in place; zsh keeps the killed
  // draft in its kill ring, so Ctrl-Y can restore it. Enter is never sent.
  const reuseCommand = useCallback(
    (command: string): void => {
      if (controls === null || command === "") return;
      const plan = planCommandReuse(
        liveEditingItem(uiSnapshotRef.current),
        command,
      );
      if (!plan) return;
      feed.current?.revealLive();
      terminalInput.current?.focus();
      void controls
        .reuseCommand(plan.command, plan.clearDraft)
        .catch((error) => setActionError(String(error)));
    },
    [controls, uiSnapshotRef, setActionError],
  );

  const insertCompletion = useCallback(
    (candidate: string): void => {
      const plan = planCompletionInsertion(
        liveEditingItem(uiSnapshotRef.current),
        candidate,
      );
      if (controls === null || plan === null) return;
      feed.current?.revealLive();
      const paste = (): Promise<void> => controls.paste(plan.text);
      const insert = plan.clearWord
        ? controls.key(makeCharacterInput("w", { control: true })).then(paste)
        : paste();
      void insert.catch((error) => setActionError(String(error)));
    },
    [controls, uiSnapshotRef, setActionError],
  );

  const sendMouse = useCallback(
    (input: MouseInput): void => {
      if (input.action === "press") terminalInput.current?.reset();
      if (controls === null) return;
      void controls
        .mouse(input)
        .catch((error) => setActionError(String(error)));
    },
    [controls, setActionError],
  );

  const scrollTerminal = useCallback(
    (deltaRows: number): void => {
      if (controls === null || deltaRows === 0) return;
      void controls
        .scroll(deltaRows)
        .catch((error) => setActionError(String(error)));
    },
    [controls, setActionError],
  );

  const scrollTerminalToBottom = useCallback((): void => {
    if (controls === null) return;
    void controls
      .scrollBottom()
      .catch((error) => setActionError(String(error)));
  }, [controls, setActionError]);

  const sendBarKey = (input: KeyInput) => {
    terminalInput.current?.reset();
    const tap = { ...input, action: "tap" } as const;
    if (feedPresented && isPlainEnter(input)) sendInputNewline(tap);
    else sendKey(tap);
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
    reuseCommand,
    insertCompletion,
    sendMouse,
    scrollTerminal,
    scrollTerminalToBottom,
  };
}
