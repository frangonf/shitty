import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

import { activateTerminalInput } from "./terminalFocus";
import {
  diffImeText,
  isModifier,
  isPlainEnter,
  keyboardEventToInput,
  makeKeyInput,
  NO_MODIFIERS,
  type KeyInput,
  type KeyModifiers,
} from "./terminalInput";

export interface TerminalInputHandle {
  focus: () => void;
  reset: () => void;
}

interface TerminalInputProps {
  disabled: boolean;
  /**
   * Set while a running application owns the remote buffer. Deletions are
   * never mirrored as backspaces in this mode; only inserted text is sent.
   */
  appendOnly: boolean;
  armed?: KeyModifiers;
  onConsumeModifiers?: () => void;
  onKey: (input: KeyInput) => void;
  onText: (text: string) => void;
  onNewline: (input?: KeyInput) => void;
  onPaste: (text: string) => void;
}

const MAX_MIRROR_CODEPOINTS = 1024;

export const TerminalInput = forwardRef<
  TerminalInputHandle,
  TerminalInputProps
>(function TerminalInput(
  {
    appendOnly,
    disabled,
    armed = NO_MODIFIERS,
    onConsumeModifiers,
    onKey,
    onText,
    onNewline,
    onPaste,
  },
  ref,
) {
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  const mirror = useRef("");
  const composing = useRef(false);
  // Only release keys this sink accepted. A key-up can land in a new
  // session, after composition or after the remote app handed back the PTY.
  const held = useRef(
    new Map<string, { input: KeyInput; sticky: KeyModifiers }>(),
  );

  const resetMirror = (): void => {
    composing.current = false;
    mirror.current = "";
    if (textarea.current) textarea.current.value = "";
  };

  useImperativeHandle(ref, () => ({
    focus: () => {
      if (textarea.current) activateTerminalInput(textarea.current);
    },
    reset: resetMirror,
  }));

  // The mirror only describes locally typed text. When a running application
  // takes over or hands the terminal back to the shell, anything remembered
  // from the previous owner must not turn into backspaces against the next
  // buffer.
  const inputMode = useRef(appendOnly);
  useEffect(() => {
    if (!disabled && inputMode.current === appendOnly) return;
    inputMode.current = appendOnly;
    held.current.clear();
    composing.current = false;
    mirror.current = "";
    if (textarea.current) textarea.current.value = "";
  }, [appendOnly, disabled]);

  const emitMutation = (next: string): void => {
    const edit = diffImeText(mirror.current, next);
    if (!appendOnly) {
      for (let index = 0; index < edit.backspaces; index += 1) {
        onKey(makeKeyInput("backspace"));
      }
    }
    if (edit.inserted !== "") {
      if (
        (appendOnly || edit.backspaces === 0) &&
        /^(?:\r\n?|\n)$/u.test(edit.inserted)
      ) {
        onNewline();
        resetMirror();
        return;
      }
      if (/\r|\n/u.test(edit.inserted)) {
        onPaste(edit.inserted.replaceAll(/\r\n?|\n/gu, "\n"));
      } else {
        onText(edit.inserted);
      }
    }
    mirror.current = next;
    if (Array.from(next).length > MAX_MIRROR_CODEPOINTS) resetMirror();
  };

  // No key-up arrives after focus moves or a composition starts. Release the
  // keys here, newest first, or the remote app keeps treating them as held.
  const releaseHeld = (): void => {
    const keys = [...held.current.values()].reverse();
    held.current.clear();
    if (disabled) return;
    for (const { input } of keys) {
      const modifiers = { ...input.modifiers };
      const own = /^(shift|control|alt|meta)(?:Left|Right)$/.exec(
        input.code.kind,
      )?.[1];
      if (own) modifiers[own as "shift" | "control" | "alt" | "meta"] = false;
      onKey({ ...input, modifiers, action: "release" });
    }
  };

  const onInput = (event: FormEvent<HTMLTextAreaElement>): void => {
    if (!composing.current) emitMutation(event.currentTarget.value);
  };

  const emitKey = (
    event: ReactKeyboardEvent<HTMLTextAreaElement>,
    released: boolean,
  ): void => {
    // Candidate selection belongs to the IME until compositionend commits it.
    if (disabled || composing.current) return;
    // Let the platform deliver Cmd+V through the existing paste handler.
    if (
      event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      event.key.toLowerCase() === "v"
    )
      return;
    const input = keyboardEventToInput(
      event.nativeEvent,
      released ? "release" : undefined,
    );
    if (!input) return;
    const id = event.code || event.key.toLowerCase();
    const modifier = isModifier(input);
    if (released && !held.current.has(id)) return;
    // A non-cancelable text event belongs to the IME. Sending it here as
    // well as in onInput would insert it twice.
    if (
      !released &&
      !event.cancelable &&
      input.text &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey
    )
      return;
    event.preventDefault();
    const sticky =
      held.current.get(id)?.sticky ?? (modifier ? NO_MODIFIERS : armed);
    if (released) held.current.delete(id);
    else {
      if (event.repeat && !held.current.has(id)) return;
      held.current.set(id, { input, sticky });
      if (!modifier) resetMirror();
    }
    if (sticky.control || sticky.shift || sticky.alt) {
      input.modifiers.control ||= sticky.control;
      input.modifiers.shift ||= sticky.shift;
      input.modifiers.alt ||= sticky.alt;
      if (input.action === "press") onConsumeModifiers?.();
    }
    if (isPlainEnter(input)) onNewline(input);
    else onKey(input);
  };

  return (
    <textarea
      ref={textarea}
      // Keep the IME target at the bottom of the workspace resized above Gboard.
      className="pointer-events-none absolute bottom-0 left-0 h-px w-px resize-none opacity-0"
      aria-label="Terminal input"
      disabled={disabled}
      autoCapitalize="none"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      enterKeyHint="enter"
      onInput={onInput}
      onKeyDown={(event) => emitKey(event, false)}
      onKeyUp={(event) => emitKey(event, true)}
      onBlur={releaseHeld}
      onCompositionStart={() => {
        releaseHeld();
        composing.current = true;
      }}
      onCompositionEnd={(event) => {
        composing.current = false;
        emitMutation(event.currentTarget.value);
      }}
      onPaste={(event) => {
        event.preventDefault();
        onPaste(event.clipboardData.getData("text/plain"));
        resetMirror();
      }}
    />
  );
});
