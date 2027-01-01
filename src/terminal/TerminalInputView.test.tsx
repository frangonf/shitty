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

  it("routes physical Enter through the composer with its action intact", () => {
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

    expect(onNewline.mock.calls).toMatchObject([
      [{ action: "press", code: { kind: "enter" } }],
      [{ action: "release", code: { kind: "enter" } }],
    ]);
    expect(onKey).not.toHaveBeenCalled();
  });

  it("delivers physical text once as press, repeat and release, even if Shift comes up first", () => {
    const { textarea, onKey, onText } = renderInput();
    const key = (
      type: string,
      key: string,
      code: string,
      shiftKey: boolean,
      repeat = false,
    ) => {
      const event = new KeyboardEvent(type, {
        key,
        code,
        shiftKey,
        repeat,
        bubbles: true,
        cancelable: true,
      });
      textarea.dispatchEvent(event);
      return event.defaultPrevented;
    };
    key("keydown", "Shift", "ShiftRight", true);
    expect(key("keydown", "!", "Digit1", true)).toBe(true);
    expect(key("keydown", "!", "Digit1", true, true)).toBe(true);
    key("keyup", "Shift", "ShiftRight", false);
    key("keyup", "1", "Digit1", false);
    expect(
      onKey.mock.calls.map(([input]) => [
        input.code,
        input.action,
        input.modifiers.shift,
        input.unshifted,
      ]),
    ).toEqual([
      [{ kind: "shiftRight" }, "press", true, null],
      [{ kind: "character", value: "1" }, "press", true, "1"],
      [{ kind: "character", value: "1" }, "repeat", true, "1"],
      [{ kind: "shiftRight" }, "release", false, null],
      [{ kind: "character", value: "1" }, "release", false, "1"],
    ]);
    expect(onKey.mock.calls[1]?.[0].text).toBe("!");
    expect(onText).not.toHaveBeenCalled();
  });

  it("leaves Android composition and dead keys to the IME and drops orphan releases", () => {
    const { textarea, onKey, onText, rerender } = renderInput();
    for (const [type, key, keyCode] of [
      ["keydown", "a", 229],
      ["keyup", "a", 65],
      ["keydown", "Dead", 0],
    ] as const) {
      const event = new KeyboardEvent(type, {
        key,
        keyCode,
        code: "KeyA",
        bubbles: true,
        cancelable: true,
      });
      textarea.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    textarea.value = "á";
    textarea.dispatchEvent(new InputEvent("input", { bubbles: true }));
    expect(onText).toHaveBeenCalledExactlyOnceWith("á");
    const send = (type: string) =>
      textarea.dispatchEvent(
        new KeyboardEvent(type, {
          key: "a",
          code: "KeyA",
          bubbles: true,
          cancelable: true,
        }),
      );
    send("keydown");
    rerender(true);
    send("keyup");
    expect(onKey).toHaveBeenCalledOnce();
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

  it("keeps a native paste gesture on the textarea and releases a held key once when focus leaves", () => {
    const { textarea, onKey } = renderInput();
    const paste = new KeyboardEvent("keydown", {
      key: "v",
      code: "KeyV",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    textarea.dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(false);
    textarea.focus();
    const key = (type: string) =>
      textarea.dispatchEvent(
        new KeyboardEvent(type, {
          key: "ArrowUp",
          code: "ArrowUp",
          bubbles: true,
          cancelable: true,
        }),
      );
    key("keydown");
    textarea.blur();
    textarea.focus();
    key("keyup");
    expect(onKey.mock.calls).toMatchObject([
      [{ action: "press", code: { kind: "arrowUp" } }],
      [{ action: "release", code: { kind: "arrowUp" } }],
    ]);
  });

  it("releases held modifiers last when focus leaves or a composition starts", () => {
    for (const leave of ["blur", "compositionstart"]) {
      const { textarea, onKey } = renderInput();
      textarea.focus();
      const down = (key: string, code: string) =>
        textarea.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            code,
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
      down("Control", "ControlLeft");
      down("a", "KeyA");
      if (leave === "blur") textarea.blur();
      else
        textarea.dispatchEvent(new CompositionEvent(leave, { bubbles: true }));
      expect(
        onKey.mock.calls.map(([input]) => [
          input.action,
          input.modifiers.control,
        ]),
      ).toEqual([
        ["press", true],
        ["press", true],
        ["release", true],
        ["release", false],
      ]);
      expect(onKey.mock.calls[3]![0].code.kind).toBe("controlLeft");
    }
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
