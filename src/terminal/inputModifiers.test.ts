import { describe, expect, it } from "vitest";

import { splitModifiedText } from "./inputModifiers";
import { NO_MODIFIERS } from "./terminalInput";

describe("sticky modifiers with IME text", () => {
  it("sends the next typed character with the armed modifier", () => {
    expect(splitModifiedText("p", { ...NO_MODIFIERS, control: true })).toEqual({
      key: "p",
      rest: "",
    });
  });

  it("leaves unmodified typing alone", () => {
    expect(splitModifiedText("hello", NO_MODIFIERS)).toEqual({
      key: null,
      rest: "hello",
    });
  });

  it("applies the modifier to the first codepoint of longer input", () => {
    expect(splitModifiedText("hello", { ...NO_MODIFIERS, alt: true })).toEqual({
      key: "h",
      rest: "ello",
    });
  });

  it("keeps multi-codepoint characters intact when no modifier is armed", () => {
    expect(splitModifiedText("界🙂", NO_MODIFIERS)).toEqual({
      key: null,
      rest: "界🙂",
    });
  });
});
