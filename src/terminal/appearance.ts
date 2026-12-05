const LIGHT_THEME_QUERY = "(prefers-color-scheme: light)";

export type AppearancePreference = "system" | "dark" | "eink";

export function parseAppearance(value: string | null): AppearancePreference {
  if (value === "1" || value === "eink") return "eink";
  if (value === "dark") return "dark";
  // Older builds wrote "0" on startup, even without a user choice.
  return "system";
}

export function readSystemLightTheme(): boolean {
  return window.matchMedia?.(LIGHT_THEME_QUERY).matches ?? false;
}

export function subscribeToSystemTheme(onChange: () => void): () => void {
  const theme = window.matchMedia?.(LIGHT_THEME_QUERY);
  theme?.addEventListener?.("change", onChange);
  return () => theme?.removeEventListener?.("change", onChange);
}
