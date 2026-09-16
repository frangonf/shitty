import { describe, expect, it } from "vitest";

import {
  detectLayoutOrientation,
  HEADER_VISIBILITY_STORAGE_KEY,
  isHeaderVisible,
  loadHeaderVisibilityPreferences,
  saveHeaderVisibilityPreferences,
  shouldShowTopBar,
  updateHeaderVisibility,
} from "./headerVisibility";

describe("terminal header visibility", () => {
  it("uses the device orientation instead of the keyboard-sized visual viewport", () => {
    expect(detectLayoutOrientation("portrait-primary", 1080, 2400)).toBe(
      "portrait",
    );
    expect(detectLayoutOrientation("landscape-primary", 2400, 1080)).toBe(
      "landscape",
    );
    expect(detectLayoutOrientation(undefined, 2400, 1080)).toBe("landscape");
  });

  it("defaults to visible in portrait and hidden in landscape with separate overrides", () => {
    expect(isHeaderVisible("portrait", {})).toBe(true);
    expect(isHeaderVisible("landscape", {})).toBe(false);

    const landscapeShown = updateHeaderVisibility({}, "landscape", true);
    expect(isHeaderVisible("landscape", landscapeShown)).toBe(true);
    expect(isHeaderVisible("portrait", landscapeShown)).toBe(true);

    const portraitHidden = updateHeaderVisibility(
      landscapeShown,
      "portrait",
      false,
    );
    expect(isHeaderVisible("portrait", portraitHidden)).toBe(false);
    expect(isHeaderVisible("landscape", portraitHidden)).toBe(true);
  });

  it("keeps the disconnected header reachable and applies defaults when connected", () => {
    expect(shouldShowTopBar(false, "landscape", {})).toBe(true);
    expect(shouldShowTopBar(true, "portrait", {})).toBe(true);
    expect(shouldShowTopBar(true, "landscape", {})).toBe(false);
  });

  it("persists only valid per-orientation overrides", () => {
    const stored = new Map<string, string>();
    const storage = {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    };

    saveHeaderVisibilityPreferences(storage, {
      portrait: false,
      landscape: true,
    });
    expect(loadHeaderVisibilityPreferences(storage)).toEqual({
      portrait: false,
      landscape: true,
    });

    stored.set(
      HEADER_VISIBILITY_STORAGE_KEY,
      JSON.stringify({ portrait: "invalid", landscape: false, extra: true }),
    );
    expect(loadHeaderVisibilityPreferences(storage)).toEqual({
      landscape: false,
    });

    stored.set(HEADER_VISIBILITY_STORAGE_KEY, "not json");
    expect(loadHeaderVisibilityPreferences(storage)).toEqual({});
  });
});
