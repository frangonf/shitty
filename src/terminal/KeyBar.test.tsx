import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

import { KeyBar } from "./KeyBar";
import {
  NO_MODIFIERS,
  type KeyInput,
  type KeyModifiers,
} from "./terminalInput";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

interface KeyBarHarness {
  host: HTMLDivElement;
  onKey: ReturnType<typeof vi.fn<(input: KeyInput) => void>>;
  onOpenSettings: ReturnType<typeof vi.fn>;
  mount: () => void;
  unmount: () => void;
}

function renderKeyBar(
  extraKeys: import("./shortcuts").Shortcut[] = [],
): KeyBarHarness {
  const onKey = vi.fn<(input: KeyInput) => void>();
  const onOpenSettings = vi.fn();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);

  function Harness() {
    const [modifiers, setModifiers] = useState<KeyModifiers>(NO_MODIFIERS);
    return (
      <KeyBar
        extraKeys={extraKeys}
        modifiers={modifiers}
        onToggleModifier={(modifier) =>
          setModifiers((current) => ({
            ...current,
            [modifier]: !current[modifier],
          }))
        }
        onClearModifiers={() => setModifiers(NO_MODIFIERS)}
        onKey={onKey}
        onOpenSettings={onOpenSettings}
      />
    );
  }

  return {
    host,
    onKey,
    onOpenSettings,
    mount: () => {
      act(() => {
        root.render(<Harness />);
      });
    },
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

describe("terminal key bar", () => {
  it("keeps mouse focus on the terminal input without suppressing the key action", () => {
    const harness = renderKeyBar();
    harness.mount();

    const tab = Array.from(harness.host.querySelectorAll("button")).find(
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
    expect(harness.onKey).toHaveBeenCalledOnce();
    expect(harness.onKey.mock.calls[0]?.[0]).toMatchObject({
      code: { kind: "tab" },
    });

    harness.unmount();
  });

  it("sends Shift+Enter for multiline input and clears the modifier", () => {
    const harness = renderKeyBar();
    harness.mount();

    const shift = Array.from(harness.host.querySelectorAll("button")).find(
      (button) => button.textContent === "Shift",
    );
    const enter = harness.host.querySelector<HTMLButtonElement>(
      'button[aria-label="Enter"]',
    );
    act(() => shift?.click());
    expect(shift?.getAttribute("aria-pressed")).toBe("true");
    act(() => enter?.click());

    expect(harness.onKey).toHaveBeenCalledOnce();
    expect(harness.onKey.mock.calls[0]?.[0]).toMatchObject({
      code: { kind: "enter" },
    });
    expect(harness.onKey.mock.calls[0]?.[0].modifiers.shift).toBe(true);
    expect(shift?.getAttribute("aria-pressed")).toBe("false");

    harness.unmount();
  });

  it("places settings in the horizontally scrolling key strip after Ctrl+C", () => {
    const harness = renderKeyBar();
    harness.mount();

    const settings = harness.host.querySelector<HTMLButtonElement>(
      'button[aria-label="Settings"]',
    );
    expect(settings).not.toBeNull();
    expect(settings?.parentElement?.className).toContain("overflow-x-auto");
    expect(settings?.previousElementSibling?.getAttribute("aria-label")).toBe(
      "Ctrl+C",
    );
    act(() => settings?.click());
    expect(harness.onOpenSettings).toHaveBeenCalledOnce();

    harness.unmount();
  });
});

it("sends optional shortcuts as encoded key inputs", () => {
  const harness = renderKeyBar(["Ctrl+R", "Home"]);
  harness.mount();
  const click = (label: string) =>
    act(() =>
      [...harness.host.querySelectorAll("button")]
        .find((b) => b.textContent === label)!
        .click(),
    );
  click("Ctrl+R");
  click("Home");
  expect(harness.onKey.mock.calls[0]?.[0]).toMatchObject({
    code: { kind: "character", value: "r" },
    modifiers: { control: true },
  });
  expect(harness.onKey.mock.calls[1]?.[0].code).toEqual({ kind: "home" });
  harness.unmount();
});

it("applies armed modifiers once to extra keys and preserves named chords", () => {
  const harness = renderKeyBar(["Home", "Ctrl+R", "|"]);
  harness.mount();
  const click = (label: string) =>
    act(() =>
      [...harness.host.querySelectorAll("button")]
        .find((button) => button.textContent === label)!
        .click(),
    );
  click("Shift");
  click("Home");
  click("Home");
  click("Alt");
  click("Ctrl+R");
  click("|");
  expect(harness.onKey.mock.calls.map(([input]) => input)).toMatchObject([
    { code: { kind: "home" }, modifiers: { shift: true } },
    { code: { kind: "home" }, modifiers: { shift: false } },
    {
      code: { kind: "character", value: "r" },
      modifiers: { control: true, alt: false },
    },
    { code: { kind: "character", value: "|" }, modifiers: { alt: false } },
  ]);
  harness.unmount();
});
