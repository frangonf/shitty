import { describe, expect, it } from "vitest";

import { initialSessionState, reduceSessionEvent } from "./sessionState";

describe("session event state", () => {
  it("resets metadata before a new connection", () => {
    const state = reduceSessionEvent(
      { ...initialSessionState, title: "old", error: "failed" },
      { type: "reset" },
    );

    expect(state).toEqual(initialSessionState);
  });

  it("increments semantic feed demand without storing item payloads in events", () => {
    const state = reduceSessionEvent(initialSessionState, {
      type: "uiRevision",
    });

    expect(state.uiRevision).toBe(1);
  });

  it("records whether integrated zsh launched for presentation fallback", () => {
    expect(initialSessionState.shittyUiAvailable).toBeNull();

    const active = reduceSessionEvent(initialSessionState, {
      type: "shittyUiAvailable",
      available: true,
    });
    expect(active.shittyUiAvailable).toBe(true);

    const unavailable = reduceSessionEvent(initialSessionState, {
      type: "shittyUiAvailable",
      available: false,
    });
    expect(unavailable.shittyUiAvailable).toBe(false);
  });

  it("surfaces host-key changes for explicit approval", () => {
    const state = reduceSessionEvent(initialSessionState, {
      type: "hostKeyPrompt",
      host: "example.com",
      port: 22,
      algorithm: "ssh-ed25519",
      fingerprint: "SHA256:new",
      previousFingerprint: "SHA256:old",
    });

    expect(state.hostKeyPrompt?.previousFingerprint).toBe("SHA256:old");
  });

  it("increments frame demand without storing frame payloads in React state", () => {
    const state = reduceSessionEvent(initialSessionState, {
      type: "frameReady",
    });

    expect(state.frameRevision).toBe(1);
  });
});
