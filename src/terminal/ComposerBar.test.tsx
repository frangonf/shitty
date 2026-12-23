import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ComposerBar, type ComposerBarProps } from "./ComposerBar";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function renderComposer(overrides: Partial<ComposerBarProps> = {}): {
  container: HTMLDivElement;
  onFocus: ReturnType<typeof vi.fn>;
  onRun: ReturnType<typeof vi.fn>;
  onStop: ReturnType<typeof vi.fn>;
} {
  const onFocus = vi.fn();
  const onRun = vi.fn();
  const onStop = vi.fn();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(
      <ComposerBar
        phase="editing"
        command=""
        cursorOffset={0}
        onFocus={onFocus}
        onRun={onRun}
        onStop={onStop}
        {...overrides}
      />,
    );
  });
  return { container, onFocus, onRun, onStop };
}

function button(container: HTMLDivElement, label: string): HTMLButtonElement {
  const match = container.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`,
  );
  if (!match) throw new Error(`button ${label} missing`);
  return match;
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
});

describe("composer bar", () => {
  it("projects the editing buffer with a caret and a run action", () => {
    const { container, onFocus, onRun } = renderComposer({
      phase: "editing",
      command: "git status",
      cursorOffset: 3,
    });

    expect(container.textContent).toContain("git status");
    act(() => button(container, "Focus the command composer").click());
    act(() => button(container, "Run command").click());

    expect(onFocus).toHaveBeenCalledOnce();
    expect(onRun).toHaveBeenCalledOnce();
  });

  it("keeps a multiline command on one line and reveals the cursor", () => {
    const bounds = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        return this.tagName === "CODE"
          ? new DOMRect(0, 0, 100, 20)
          : new DOMRect(220, 0, 2, 20);
      });
    try {
      const { container } = renderComposer({
        command: "echo first\necho second",
        cursorOffset: 22,
      });
      const line = container.querySelector("code")!;
      expect(line.textContent).toBe("echo first↵echo second");
      expect(line.scrollLeft).toBe(122);
    } finally {
      bounds.mockRestore();
    }
  });

  it("shows the empty-state hint while the shell buffer is empty", () => {
    const { container } = renderComposer({
      phase: "editing",
      command: "",
      cursorOffset: 0,
    });

    expect(container.textContent).toContain("type to run…");
  });

  it("offers a stop action while a command owns the terminal", () => {
    const { container, onFocus, onStop } = renderComposer({
      phase: "running",
      command: "pi --tui-mode regular",
    });

    expect(container.textContent).toContain("pi --tui-mode regular");
    expect(container.textContent).toContain("running");
    act(() => button(container, "Focus the running command input").click());
    act(() => button(container, "Stop command").click());

    expect(onFocus).toHaveBeenCalledOnce();
    expect(onStop).toHaveBeenCalledOnce();
  });

  it("falls back to a neutral prompt before the shell reports a buffer", () => {
    const { container, onRun } = renderComposer({ phase: "idle" });

    expect(container.textContent).toContain("type a command…");
    act(() => button(container, "Run command").click());

    expect(onRun).toHaveBeenCalledOnce();
  });
});
