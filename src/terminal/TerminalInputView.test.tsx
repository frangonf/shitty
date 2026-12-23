import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TerminalInput } from "./TerminalInputView";
import type { KeyInput } from "./terminalInput";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: Array<{
  root: ReturnType<typeof createRoot>;
  host: HTMLElement;
}> = [];

afterEach(() => {
  for (const { root, host } of mounted.splice(0)) {
    act(() => root.unmount());
    host.remove();
  }
});

function renderInput({ appendOnly = false }: { appendOnly?: boolean } = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const onKey = vi.fn<(input: KeyInput) => void>();
  const onText = vi.fn();
  const onNewline = vi.fn();
  const onPaste = vi.fn();
  act(() => {
    root.render(
      <TerminalInput
        disabled={false}
        appendOnly={appendOnly}
        onKey={onKey}
        onText={onText}
        onNewline={onNewline}
        onPaste={onPaste}
      />,
    );
  });
  const textarea = host.querySelector("textarea");
  if (!textarea) throw new Error("terminal input missing");
  const rerender = (nextAppendOnly: boolean): void => {
    act(() => {
      root.render(
        <TerminalInput
          disabled={false}
          appendOnly={nextAppendOnly}
          onKey={onKey}
          onText={onText}
          onNewline={onNewline}
          onPaste={onPaste}
        />,
      );
    });
  };
  return { textarea, onKey, onText, onNewline, onPaste, rerender };
}

describe("terminal input view", () => {
  it("keeps the IME sink at the bottom of the visible terminal shell", () => {
    const { textarea } = renderInput();

    expect(textarea.className).toContain("bottom-0");
    expect(textarea.className).not.toContain("top-0");
  });

  it("turns a keyboard Enter press into a composer newline rather than shell Enter", () => {
    const { textarea, onKey, onNewline } = renderInput();

    act(() => {
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
      textarea.dispatchEvent(
        new KeyboardEvent("keyup", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        }),
      );
    });

    expect(onNewline).toHaveBeenCalledOnce();
    expect(onKey).not.toHaveBeenCalled();
  });

  it("turns a single Gboard line-break mutation into the newline action", () => {
    const { textarea, onText, onNewline, onPaste } = renderInput();
    textarea.value = "hello";
    act(() => {
      textarea.dispatchEvent(new InputEvent("input", { bubbles: true }));
    });
    textarea.value = "hello\n";

    act(() => {
      textarea.dispatchEvent(new InputEvent("input", { bubbles: true }));
    });

    expect(onText).toHaveBeenCalledWith("hello");
    expect(onNewline).toHaveBeenCalledOnce();
    expect(onPaste).not.toHaveBeenCalled();
    expect(textarea.value).toBe("");
  });

  it("keeps a multi-line IME mutation as one paste", () => {
    const { textarea, onText, onNewline, onPaste } = renderInput();
    textarea.value = "one\ntwo";

    act(() => {
      textarea.dispatchEvent(new InputEvent("input", { bubbles: true }));
    });

    expect(onPaste).toHaveBeenCalledWith("one\ntwo");
    expect(onText).not.toHaveBeenCalled();
    expect(onNewline).not.toHaveBeenCalled();
  });

  it("never mirrors IME deletions as backspaces while a running app owns the buffer", () => {
    const { textarea, onKey, onText } = renderInput({ appendOnly: true });
    textarea.value = "hello";
    act(() => {
      textarea.dispatchEvent(new InputEvent("input", { bubbles: true }));
    });
    textarea.value = "hell";
    act(() => {
      textarea.dispatchEvent(new InputEvent("input", { bubbles: true }));
    });

    expect(onText).toHaveBeenCalledWith("hello");
    expect(onKey).not.toHaveBeenCalled();

    textarea.value = "hello!";
    act(() => {
      textarea.dispatchEvent(new InputEvent("input", { bubbles: true }));
    });

    expect(onText).toHaveBeenLastCalledWith("o!");
    expect(onKey).not.toHaveBeenCalled();
  });

  it("clears the mirror when a running app hands the terminal back to the shell", () => {
    const { textarea, onKey, onText, rerender } = renderInput({
      appendOnly: true,
    });
    textarea.value = "typed into pi";
    act(() => {
      textarea.dispatchEvent(new InputEvent("input", { bubbles: true }));
    });

    expect(onText).toHaveBeenCalledWith("typed into pi");

    rerender(false);
    textarea.value = "ls";
    act(() => {
      textarea.dispatchEvent(new InputEvent("input", { bubbles: true }));
    });

    expect(onKey).not.toHaveBeenCalled();
    expect(onText).toHaveBeenLastCalledWith("ls");
  });

  it("still mirrors backspaces for the shell composer", () => {
    const { textarea, onKey } = renderInput();
    textarea.value = "hello";
    act(() => {
      textarea.dispatchEvent(new InputEvent("input", { bubbles: true }));
    });
    textarea.value = "hel";
    act(() => {
      textarea.dispatchEvent(new InputEvent("input", { bubbles: true }));
    });

    expect(onKey).toHaveBeenCalledTimes(2);
    expect(onKey.mock.calls[0]?.[0]?.code).toEqual({ kind: "backspace" });
  });

  it("keeps the newline action in append-only mode after a suggestion rewrite", () => {
    const { textarea, onNewline } = renderInput({ appendOnly: true });
    textarea.value = "hi";
    act(() => {
      textarea.dispatchEvent(new InputEvent("input", { bubbles: true }));
    });
    textarea.value = "\n";

    act(() => {
      textarea.dispatchEvent(new InputEvent("input", { bubbles: true }));
    });

    expect(onNewline).toHaveBeenCalledOnce();
  });
});

it("leaves Enter and navigation to the IME until the candidate is committed", () => {
  const { textarea, onNewline, onKey, onText } = renderInput();
  act(() => {
    textarea.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true }),
    );
    textarea.value = "漢";
    for (const key of ["ArrowDown", "Enter"]) {
      for (const type of ["keydown", "keyup"]) {
        const event = new KeyboardEvent(type, {
          bubbles: true,
          cancelable: true,
          isComposing: true,
          key,
        });
        textarea.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
      }
    }
    textarea.dispatchEvent(
      new CompositionEvent("compositionend", { bubbles: true, data: "漢" }),
    );
  });
  expect(onText).toHaveBeenCalledExactlyOnceWith("漢");
  expect(onNewline).not.toHaveBeenCalled();
  expect(onKey).not.toHaveBeenCalled();
});
