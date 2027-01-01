import { describe, expect, it } from "vitest";

import {
  diffImeText,
  keyboardEventToInput,
  makeKeyInput,
  pointerMouseButton,
} from "./terminalInput";

describe("terminal input", () => {
  it("describes accessory keys semantically instead of encoding bytes", () => {
    expect(makeKeyInput("arrowUp", { control: true })).toEqual({
      code: { kind: "arrowUp" },
      action: "press",
      modifiers: {
        shift: false,
        alt: false,
        control: true,
        meta: false,
        capsLock: false,
        numLock: false,
      },
      text: null,
      unshifted: null,
    });
  });

  it("turns an IME mirror replacement into backspaces and committed text", () => {
    expect(diffImeText("hello", "helX")).toEqual({
      backspaces: 2,
      inserted: "X",
    });
  });

  it("lets AltGraph text flow through the IME instead of treating it as Ctrl+Alt", () => {
    const event = {
      key: "@",
      shiftKey: false,
      altKey: true,
      ctrlKey: true,
      metaKey: false,
      repeat: false,
      getModifierState: (name: string) => name === "AltGraph",
    } as unknown as KeyboardEvent;

    expect(keyboardEventToInput(event)).toBeNull();
  });

  it("does not resend an unchanged IME mirror", () => {
    expect(diffImeText("é", "é")).toEqual({ backspaces: 0, inserted: "" });
  });

  it("maps keyboard layout text separately from the physical key and retains Super", () => {
    const key = keyboardEventToInput(
      new KeyboardEvent("keydown", {
        code: "KeyQ",
        key: "ä",
        metaKey: true,
      }),
    );
    expect(key).toMatchObject({
      code: { kind: "character", value: "q" },
      text: "ä",
      unshifted: "ä",
      modifiers: { meta: true },
    });
    expect(
      keyboardEventToInput(new KeyboardEvent("keydown", { key: "İ" }))
        ?.unshifted,
    ).toBe("İ");
    expect(
      keyboardEventToInput(new KeyboardEvent("keydown", { key: "F24" }))?.code,
    ).toEqual({ kind: "function", value: 24 });
    expect(
      keyboardEventToInput(
        new KeyboardEvent("keydown", { code: "NumpadEnter", key: "Enter" }),
      )?.code,
    ).toEqual({ kind: "numpadEnter" });
  });

  it("releases touch mouse tracking as the primary button after cancellation", () => {
    expect(pointerMouseButton("touch", -1, "release")).toBe("left");
  });
});
