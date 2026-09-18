import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TerminalInput } from "./TerminalInputView";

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

function renderInput() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const onKey = vi.fn();
  const onText = vi.fn();
  const onNewline = vi.fn();
  const onPaste = vi.fn();
  act(() => {
    root.render(
      <TerminalInput
        disabled={false}
        onKey={onKey}
        onText={onText}
        onNewline={onNewline}
        onPaste={onPaste}
      />,
    );
  });
  const textarea = host.querySelector("textarea");
  if (!textarea) throw new Error("terminal input missing");
  return { textarea, onKey, onText, onNewline, onPaste };
}

describe("terminal input view", () => {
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
});
