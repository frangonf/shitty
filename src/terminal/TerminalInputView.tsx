import {
  forwardRef,
  useImperativeHandle,
  useRef,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

import { activateTerminalInput } from "./terminalFocus";
import {
  diffImeText,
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
  onKey: (input: KeyInput) => void;
  onText: (text: string) => void;
  onNewline: () => void;
  onPaste: (text: string) => void;
}

const MAX_MIRROR_CODEPOINTS = 1024;

export const TerminalInput = forwardRef<
  TerminalInputHandle,
  TerminalInputProps
>(function TerminalInput({ disabled, onKey, onText, onNewline, onPaste }, ref) {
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

  const emitMutation = (next: string): void => {
    const edit = diffImeText(mirror.current, next);
    for (let index = 0; index < edit.backspaces; index += 1) {
      onKey(makeKeyInput("backspace"));
    }
    if (edit.inserted !== "") {
      if (edit.backspaces === 0 && /^(?:\r\n?|\n)$/u.test(edit.inserted)) {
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
    const input = keyboardEventToInput(
      event.nativeEvent,
      released ? "release" : undefined,
    );
    if (!input) return;
    event.preventDefault();
    if (input.code.kind === "enter") {
      if (!released) onNewline();
    } else {
      onKey(input);
    }
    resetMirror();
  };

  return (
    <textarea
      ref={textarea}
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
