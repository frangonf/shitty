import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { History } from "./History";
import { decodeShittyUiSnapshot } from "@shittyui/core";
import commands from "../fixtures/commands.json";

it("submits the current input before a deferred search paints and ignores composition", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  const root = createRoot(node);
  const open = vi.fn();
  try {
    act(() =>
      root.render(
        <History
          items={decodeShittyUiSnapshot(commands).items}
          pinned={new Set([2, 3])}
          initialFilter="pinned"
          onOpen={open}
          onClose={vi.fn()}
          onPin={vi.fn()}
        />,
      ),
    );
    const field = node.querySelector("input")!;
    function submit(value: string, isComposing = false) {
      act(() => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            bubbles: true,
            isComposing,
          }),
        );
      });
    }
    submit("Expected 12");
    expect(open).toHaveBeenCalledExactlyOnceWith(2, 1);
    submit("no item contains this string");
    submit("diff", true);
    expect(open).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("keeps the match in the excerpt after capitals that grow when lowered", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  const root = createRoot(node);
  const line = "\u0130".repeat(20) + " needle here";
  try {
    act(() =>
      root.render(
        <History
          items={[
            {
              kind: "shellOutput",
              id: 1,
              output: [line],
              outputTruncated: false,
            },
          ]}
          pinned={new Set()}
          initialQuery="needle"
          onOpen={vi.fn()}
          onClose={vi.fn()}
          onPin={vi.fn()}
        />,
      ),
    );
    expect(node.textContent).toContain("needle here");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
