import { expect, it } from "vitest";
import { sessionHeaderLabel } from "./sessionHeader";

it("puts the host first and identifies nonstandard ports", () => {
  expect(sessionHeaderLabel({ host: "example.com", port: 22 })).toBe(
    "example.com",
  );
  expect(sessionHeaderLabel({ host: "example.com", port: 2222 })).toBe(
    "example.com:2222",
  );
  expect(sessionHeaderLabel({ host: "::1", port: 2222 })).toBe("[::1]:2222");
});
