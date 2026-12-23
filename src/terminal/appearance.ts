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

const STORAGE_KEY = "shitty:appearance";
/** Held a boolean E-ink flag, then briefly an appearance name. */
const LEGACY_STORAGE_KEY = "shitty:renderer:eInk";

export function loadAppearance(storage: Storage): AppearancePreference {
  return parseAppearance(
    storage.getItem(STORAGE_KEY) ?? storage.getItem(LEGACY_STORAGE_KEY),
  );
}

export function saveAppearance(
  storage: Storage,
  appearance: AppearancePreference,
): void {
  storage.setItem(STORAGE_KEY, appearance);
  storage.removeItem(LEGACY_STORAGE_KEY);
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

declare global {
  interface Window {
    /** Android draws behind the system bars, outside the page. */
    ShittySystemBars?: { setTheme(theme: TerminalTheme): void };
  }
}

export function applyTheme(theme: TerminalTheme): () => void {
  const root = document.documentElement;
  root.toggleAttribute("data-eink", theme === "eink");
  root.toggleAttribute("data-light", theme === "light");
  window.ShittySystemBars?.setTheme(theme);
  return () => {
    root.removeAttribute("data-eink");
    root.removeAttribute("data-light");
  };
}

export function readSystemLightTheme(): boolean {
  return window.matchMedia?.(LIGHT_THEME_QUERY).matches ?? false;
}

export function subscribeToSystemTheme(onChange: () => void): () => void {
  const theme = window.matchMedia?.(LIGHT_THEME_QUERY);
  theme?.addEventListener?.("change", onChange);
  return () => theme?.removeEventListener?.("change", onChange);
}
