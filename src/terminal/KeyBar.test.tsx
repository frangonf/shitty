import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

import { KeyBar } from "./KeyBar";
import type { KeyInput } from "./terminalInput";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe("terminal key bar", () => {
  it("keeps mouse focus on the terminal input without suppressing the key action", () => {
    const onKey = vi.fn<(input: KeyInput) => void>();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => {
      root.render(<KeyBar onKey={onKey} onOpenSettings={vi.fn()} />);
    });

    const tab = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "Tab",
    );
    const mouseDown = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      tab?.dispatchEvent(mouseDown);
      tab?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(mouseDown.defaultPrevented).toBe(true);
    expect(onKey).toHaveBeenCalledOnce();
    expect(onKey.mock.calls[0]?.[0]).toMatchObject({
      code: { kind: "tab" },
    });

    act(() => root.unmount());
    host.remove();
  });

  it("sends Shift+Enter for multiline input and clears the modifier", () => {
    const onKey = vi.fn<(input: KeyInput) => void>();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => {
      root.render(<KeyBar onKey={onKey} onOpenSettings={vi.fn()} />);
    });

    const shift = Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === "Shift",
    );
    const enter = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Enter"]',
    );
    act(() => shift?.click());
    expect(shift?.getAttribute("aria-pressed")).toBe("true");
    act(() => enter?.click());

    expect(onKey).toHaveBeenCalledOnce();
    expect(onKey.mock.calls[0]?.[0]).toMatchObject({
      code: { kind: "enter" },
    });
    expect(onKey.mock.calls[0]?.[0].modifiers.shift).toBe(true);
    expect(shift?.getAttribute("aria-pressed")).toBe("false");

    act(() => root.unmount());
    host.remove();
  });

  it("places settings in the horizontally scrolling key strip after Ctrl+C", () => {
    const onOpenSettings = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => {
      root.render(<KeyBar onKey={vi.fn()} onOpenSettings={onOpenSettings} />);
    });

    const settings = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Settings"]',
    );
    expect(settings).not.toBeNull();
    expect(settings?.parentElement?.className).toContain("overflow-x-auto");
    expect(settings?.previousElementSibling?.getAttribute("aria-label")).toBe(
      "Ctrl+C",
    );
    act(() => settings?.click());
    expect(onOpenSettings).toHaveBeenCalledOnce();

    act(() => root.unmount());
    host.remove();
  });
});
