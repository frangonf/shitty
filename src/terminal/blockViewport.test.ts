import { describe, expect, it } from "vitest";

import { completedRowsToHide } from "./blockViewport";
import { ROW_PROMPT, ROW_PROMPT_CONTINUATION } from "./snapshot";

describe("block terminal viewport", () => {
  it("hides completed primary rows before the current prompt", () => {
    const flags = [0, ROW_PROMPT, 0, 0, 0, ROW_PROMPT, 0, 0];

    expect(
      completedRowsToHide(
        {
          rows: flags.length,
          altScreen: false,
          rowFlags: (row) => flags[row] ?? 0,
        },
        true,
      ),
    ).toBe(5);
  });

  it("keeps a visible continuation when its primary prompt is in history", () => {
    expect(
      completedRowsToHide(
        {
          rows: 6,
          altScreen: false,
          rowFlags: (row) => (row === 2 ? ROW_PROMPT_CONTINUATION : 0),
        },
        true,
      ),
    ).toBe(2);
  });

  it("keeps the complete rigid grid for alternate-screen applications", () => {
    expect(
      completedRowsToHide(
        { rows: 8, altScreen: true, rowFlags: () => ROW_PROMPT },
        true,
      ),
    ).toBe(0);
  });
});
