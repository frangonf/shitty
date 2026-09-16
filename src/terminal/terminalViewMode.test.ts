import { describe, expect, it } from "vitest";

import {
  modeAfterHeaderSwipe,
  presentedTerminalViewMode,
  showsCompletedBlocks,
} from "./terminalViewMode";

describe("terminal presentation mode", () => {
  it("temporarily presents alternate-screen applications as a terminal", () => {
    expect(presentedTerminalViewMode("blocks", false)).toBe("blocks");
    expect(presentedTerminalViewMode("blocks", true)).toBe("terminal");
    expect(presentedTerminalViewMode("terminal", false)).toBe("terminal");
  });

  it("shows completed blocks only in primary-screen block mode", () => {
    expect(showsCompletedBlocks("blocks", false, 2)).toBe(true);
    expect(showsCompletedBlocks("terminal", false, 2)).toBe(false);
    expect(showsCompletedBlocks("blocks", true, 2)).toBe(false);
    expect(showsCompletedBlocks("blocks", false, 0)).toBe(false);
  });

  it("switches modes only for deliberate horizontal header swipes", () => {
    expect(modeAfterHeaderSwipe("blocks", 200, 40, 120, 44)).toBe("terminal");
    expect(modeAfterHeaderSwipe("terminal", 120, 40, 200, 44)).toBe("blocks");
    expect(modeAfterHeaderSwipe("blocks", 200, 40, 170, 42)).toBe("blocks");
    expect(modeAfterHeaderSwipe("blocks", 200, 40, 120, 140)).toBe("blocks");
  });
});
