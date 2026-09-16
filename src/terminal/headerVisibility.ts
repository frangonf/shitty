export type LayoutOrientation = "portrait" | "landscape";

export interface HeaderVisibilityPreferences {
  portrait?: boolean;
  landscape?: boolean;
}

export const HEADER_VISIBILITY_STORAGE_KEY = "shitty:header-visibility";

export function loadHeaderVisibilityPreferences(
  storage: Pick<Storage, "getItem">,
): HeaderVisibilityPreferences {
  try {
    const raw = storage.getItem(HEADER_VISIBILITY_STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    const values = parsed as Record<string, unknown>;
    const preferences: HeaderVisibilityPreferences = {};
    if (typeof values.portrait === "boolean") {
      preferences.portrait = values.portrait;
    }
    if (typeof values.landscape === "boolean") {
      preferences.landscape = values.landscape;
    }
    return preferences;
  } catch {
    return {};
  }
}

export function saveHeaderVisibilityPreferences(
  storage: Pick<Storage, "setItem">,
  preferences: HeaderVisibilityPreferences,
): void {
  try {
    storage.setItem(HEADER_VISIBILITY_STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // A denied or full WebView store must not block terminal controls.
  }
}

export function detectLayoutOrientation(
  screenOrientation: string | undefined,
  screenWidth: number,
  screenHeight: number,
): LayoutOrientation {
  if (screenOrientation?.startsWith("landscape")) return "landscape";
  if (screenOrientation?.startsWith("portrait")) return "portrait";
  return screenWidth > screenHeight ? "landscape" : "portrait";
}

export function shouldShowTopBar(
  connected: boolean,
  orientation: LayoutOrientation,
  preferences: HeaderVisibilityPreferences,
): boolean {
  return !connected || isHeaderVisible(orientation, preferences);
}

export function isHeaderVisible(
  orientation: LayoutOrientation,
  preferences: HeaderVisibilityPreferences,
): boolean {
  return preferences[orientation] ?? orientation === "portrait";
}

export function updateHeaderVisibility(
  preferences: HeaderVisibilityPreferences,
  orientation: LayoutOrientation,
  visible: boolean,
): HeaderVisibilityPreferences {
  return { ...preferences, [orientation]: visible };
}
