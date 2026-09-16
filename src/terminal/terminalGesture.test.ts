import { describe, expect, it } from "vitest";

import {
  beginTerminalGesture,
  finishTerminalGesture,
  updateTerminalGesture,
} from "./terminalGesture";

describe("terminal touch gestures", () => {
  it("keeps small pointer movement classified as a terminal tap", () => {
    const gesture = beginTerminalGesture(7, 40, 100);

    const update = updateTerminalGesture(gesture, 44, 105, 20);

    expect(update.deltaRows).toBe(0);
    expect(finishTerminalGesture(update.gesture)).toBe("tap");
  });

  it("turns a downward drag into rows toward older scrollback", () => {
    const gesture = beginTerminalGesture(7, 40, 100);

    const update = updateTerminalGesture(gesture, 40, 150, 20);

    expect(update.deltaRows).toBe(-2);
    expect(finishTerminalGesture(update.gesture)).toBe("drag");
  });

  it("accumulates partial-cell movement across pointer updates", () => {
    const started = beginTerminalGesture(7, 40, 100);
    const first = updateTerminalGesture(started, 40, 112, 20);

    const second = updateTerminalGesture(first.gesture, 40, 121, 20);

    expect(first.deltaRows).toBe(0);
    expect(second.deltaRows).toBe(-1);
  });
});
