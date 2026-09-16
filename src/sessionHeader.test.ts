import { describe, expect, it } from "vitest";

import { sessionHeaderLabel } from "./sessionHeader";

describe("session header", () => {
  it("keeps connection identity on one compact line", () => {
    expect(sessionHeaderLabel("example.com")).toBe("connected · example.com");
    expect(sessionHeaderLabel(null)).toBe("mobile SSH terminal");
  });
});
