import { describe, expect, it } from "vitest";

import {
  activateTerminalInput,
  cursorRevealScrollTop,
  terminalCursorAnchor,
} from "./terminalFocus";

describe("terminal input focus", () => {
  it("performs a fresh focus transition when the hidden input is already active", () => {
    const input = document.createElement("textarea");
    document.body.append(input);
    input.focus();
    const events: string[] = [];
    input.addEventListener("blur", () => events.push("blur"));
    input.addEventListener("focus", () => events.push("focus"));

    activateTerminalInput(input);

    expect(events).toEqual(["blur", "focus"]);
    expect(document.activeElement).toBe(input);
    input.remove();
  });

  it("anchors Android input focus to the terminal cursor", () => {
    const input = document.createElement("textarea");
    document.body.append(input);

    activateTerminalInput(input, { x: 42, y: 180 });

    expect(input.style.left).toBe("42px");
    expect(input.style.top).toBe("180px");
    input.remove();
  });

  it("places the input anchor on the bottom edge of the cursor cell", () => {
    expect(
      terminalCursorAnchor(
        { left: 10, top: 20 },
        { x: 3, y: 4 },
        { cellWidth: 8, cellHeight: 16 },
      ),
    ).toEqual({ x: 38, y: 100 });
  });

  it("scrolls the canvas just enough to reveal the prompt line", () => {
    expect(
      cursorRevealScrollTop({
        scrollTop: 0,
        viewportHeight: 300,
        cursorTop: 380,
        cursorHeight: 20,
      }),
    ).toBe(100);
  });
});
