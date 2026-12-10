const LIGHT_THEME_QUERY = "(prefers-color-scheme: light)";

export type AppearancePreference = "system" | "dark" | "light" | "eink";

/** Palette actually painted: the appearance choice resolved with the system theme. */
export type TerminalTheme = "dark" | "light" | "eink";

export function parseAppearance(value: string | null): AppearancePreference {
  if (value === "1" || value === "eink") return "eink";
  if (value === "light") return "light";
  if (value === "dark") return "dark";
  // Older builds wrote "0" on startup, even without a user choice.
  return "system";
}

export function resolveTheme(
  appearance: AppearancePreference,
  systemLight: boolean,
): TerminalTheme {
  if (appearance === "eink") return "eink";
  if (appearance === "light") return "light";
  if (appearance === "system" && systemLight) return "light";
  return "dark";
}

export function readSystemLightTheme(): boolean {
  return window.matchMedia?.(LIGHT_THEME_QUERY).matches ?? false;
}

export function subscribeToSystemTheme(onChange: () => void): () => void {
  const theme = window.matchMedia?.(LIGHT_THEME_QUERY);
  theme?.addEventListener?.("change", onChange);
  return () => theme?.removeEventListener?.("change", onChange);
}
