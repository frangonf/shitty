import { describe, expect, it } from "vitest";

import { newlineInputForShittyUi } from "./shittyUiInput";
import type { ShittyUiSnapshot } from "./semanticSnapshot";

function snapshot(phase: "editing" | "running"): ShittyUiSnapshot {
  return {
    version: 2,
    revision: 1,
    integration: "active",
    items: [
      {
        kind: "command",
        id: 1,
        phase,
        command: phase === "editing" ? "" : "pi --tui-mode regular",
        cursorOffset: phase === "editing" ? 0 : null,
        output: [],
        workingDirectory: "/tmp",
        commandTruncated: false,
        outputTruncated: false,
        exitStatus: null,
      },
    ],
  };
}

describe("ShittyUI newline routing", () => {
  it("uses the shell multiline binding only while editing a shell command", () => {
    expect(
      newlineInputForShittyUi(true, snapshot("editing")).modifiers.alt,
    ).toBe(true);
  });

  it("sends regular Enter to a running primary-screen application", () => {
    expect(
      newlineInputForShittyUi(true, snapshot("running")).modifiers.alt,
    ).toBe(false);
  });

  it("sends regular Enter in Terminal mode", () => {
    expect(
      newlineInputForShittyUi(false, snapshot("editing")).modifiers.alt,
    ).toBe(false);
  });
});
