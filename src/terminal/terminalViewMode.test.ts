import { describe, expect, it } from "vitest";

import {
  modeAfterHeaderSwipe,
  presentedTerminalViewMode,
  presentsShittyUiFeed,
  shouldRevealLiveFeedForInput,
} from "./terminalViewMode";

describe("terminal presentation mode", () => {
  it("temporarily presents alternate-screen applications as a terminal", () => {
    expect(presentedTerminalViewMode("blocks", false)).toBe("blocks");
    expect(presentedTerminalViewMode("blocks", true)).toBe("terminal");
    expect(presentedTerminalViewMode("terminal", false)).toBe("terminal");
  });

  it("presents the feed only for established, available integration", () => {
    expect(presentsShittyUiFeed("blocks", false, true, false)).toBe(true);
    expect(presentsShittyUiFeed("blocks", false, null, false)).toBe(true);
    expect(presentsShittyUiFeed("terminal", false, true, false)).toBe(false);
    expect(presentsShittyUiFeed("blocks", true, true, false)).toBe(false);
    expect(presentsShittyUiFeed("blocks", false, false, false)).toBe(false);
    expect(presentsShittyUiFeed("blocks", false, true, true)).toBe(false);
  });

  it("returns input to live only while the feed is presented", () => {
    expect(shouldRevealLiveFeedForInput(true)).toBe(true);
    expect(shouldRevealLiveFeedForInput(false)).toBe(false);
  });

  it("switches modes only for deliberate horizontal header swipes", () => {
    expect(modeAfterHeaderSwipe("blocks", 200, 40, 120, 44)).toBe("terminal");
    expect(modeAfterHeaderSwipe("terminal", 120, 40, 200, 44)).toBe("blocks");
    expect(modeAfterHeaderSwipe("blocks", 200, 40, 170, 42)).toBe("blocks");
    expect(modeAfterHeaderSwipe("blocks", 200, 40, 120, 140)).toBe("blocks");
  });
});
