export type KeyRowVisibility = "always" | "with-keyboard" | "never";

export const KEY_ROW_VISIBILITY_STORAGE_KEY = "shitty:key-row-visibility";

export function parseKeyRowVisibility(value: string | null): KeyRowVisibility {
  return value === "with-keyboard" || value === "never" ? value : "always";
}

declare global {
  interface Window {
    __SHITTY_IME_VISIBLE__?: boolean;
  }
}

export function readImeVisibility(): boolean {
  return window.__SHITTY_IME_VISIBLE__ === true;
}

export function subscribeToImeVisibility(onChange: () => void): () => void {
  window.addEventListener("shitty:ime-visibility", onChange);
  return () => window.removeEventListener("shitty:ime-visibility", onChange);
}
