import { describe, expect, it } from "vitest";

import { resolveTestConnectionDefaults } from "./testConnectionDefaults";

describe("Android test connection defaults", () => {
  it("uses build-time host, username, and port without accepting a password", () => {
    expect(
      resolveTestConnectionDefaults({
        VITE_SHITTY_TEST_HOST: " 192.168.2.79 ",
        VITE_SHITTY_TEST_USERNAME: " fran ",
        VITE_SHITTY_TEST_PORT: "2222",
      }),
    ).toEqual({
      host: "192.168.2.79",
      username: "fran",
      port: "2222",
      configured: true,
    });
  });

  it("keeps ordinary empty form defaults when test deployment is not configured", () => {
    expect(
      resolveTestConnectionDefaults({ VITE_SHITTY_TEST_PORT: "invalid" }),
    ).toEqual({ host: "", username: "", port: "22", configured: false });
  });
});
