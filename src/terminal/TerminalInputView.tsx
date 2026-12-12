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
  isPlainEnter,
  keyboardEventToInput,
  makeKeyInput,
  type KeyInput,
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
  onKey: (input: KeyInput) => void;
  onText: (text: string) => void;
  onNewline: () => void;
  onPaste: (text: string) => void;
}

const MAX_MIRROR_CODEPOINTS = 1024;

export const TerminalInput = forwardRef<
  TerminalInputHandle,
  TerminalInputProps
>(function TerminalInput(
  { appendOnly, disabled, onKey, onText, onNewline, onPaste },
  ref,
) {
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  const mirror = useRef("");
  const composing = useRef(false);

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
    if (inputMode.current === appendOnly) return;
    inputMode.current = appendOnly;
    composing.current = false;
    mirror.current = "";
    if (textarea.current) textarea.current.value = "";
  }, [appendOnly]);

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

  const onInput = (event: FormEvent<HTMLTextAreaElement>): void => {
    if (!composing.current) emitMutation(event.currentTarget.value);
  };

  const emitKey = (
    event: ReactKeyboardEvent<HTMLTextAreaElement>,
    released: boolean,
  ): void => {
    // Candidate selection belongs to the IME until compositionend commits it.
    if (composing.current || event.nativeEvent.isComposing) return;
    const input = keyboardEventToInput(
      event.nativeEvent,
      released ? "release" : undefined,
    );
    if (!input) return;
    event.preventDefault();
    if (isPlainEnter(input)) {
      if (!released) onNewline();
    } else {
      onKey(input);
    }
    resetMirror();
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
      onCompositionStart={() => {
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
