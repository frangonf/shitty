import { describe, expect, it } from "vitest";

import { activateTerminalInput } from "./terminalFocus";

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
});
