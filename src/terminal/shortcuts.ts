import { makeCharacterInput, makeKeyInput } from "./terminalInput";
export const shortcuts = {
  "Ctrl+R": makeCharacterInput("r", { control: true }),
  "Ctrl+D": makeCharacterInput("d", { control: true }),
  "Ctrl+L": makeCharacterInput("l", { control: true }),
  Home: makeKeyInput("home"),
  End: makeKeyInput("end"),
  PgUp: makeKeyInput("pageUp"),
  PgDn: makeKeyInput("pageDown"),
};
export type Shortcut = keyof typeof shortcuts;
export const shortcutNames = Object.keys(shortcuts) as Shortcut[];
export const shortcutStorageKey = "shitty:key-row-shortcuts";
export function loadShortcuts(): Shortcut[] {
  try {
    const saved = window.localStorage.getItem(shortcutStorageKey)?.split(",");
    return shortcutNames.filter((name) => saved?.includes(name));
  } catch {
    return [];
  }
}
