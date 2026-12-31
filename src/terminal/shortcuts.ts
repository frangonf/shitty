import {
  makeCharacterInput,
  makeKeyInput,
  NO_MODIFIERS,
  type KeyInput,
} from "./terminalInput";

const navigation = {
  Home: makeKeyInput("home"),
  End: makeKeyInput("end"),
  PgUp: makeKeyInput("pageUp"),
  PgDn: makeKeyInput("pageDown"),
  Insert: makeKeyInput("insert"),
  Delete: makeKeyInput("delete"),
};

const chords = {
  "Ctrl+A": makeCharacterInput("a", { control: true }),
  "Ctrl+B": makeCharacterInput("b", { control: true }),
  "Ctrl+D": makeCharacterInput("d", { control: true }),
  "Ctrl+E": makeCharacterInput("e", { control: true }),
  "Ctrl+K": makeCharacterInput("k", { control: true }),
  "Ctrl+L": makeCharacterInput("l", { control: true }),
  "Ctrl+R": makeCharacterInput("r", { control: true }),
  "Ctrl+U": makeCharacterInput("u", { control: true }),
  "Ctrl+W": makeCharacterInput("w", { control: true }),
  "Ctrl+Z": makeCharacterInput("z", { control: true }),
  "Alt+B": makeCharacterInput("b", { alt: true }),
  "Alt+F": makeCharacterInput("f", { alt: true }),
  "Shift+Tab": makeKeyInput("tab", { shift: true }),
};

const symbols = {
  "/": makeCharacterInput("/"),
  "\\": makeCharacterInput("\\"),
  "-": makeCharacterInput("-"),
  _: makeCharacterInput("_"),
  "~": makeCharacterInput("~"),
  "|": makeCharacterInput("|"),
  $: makeCharacterInput("$"),
  "&": makeCharacterInput("&"),
  "[": makeCharacterInput("["),
  "]": makeCharacterInput("]"),
};

function functionKey(value: number): KeyInput {
  return {
    code: { kind: "function", value },
    action: "press",
    modifiers: NO_MODIFIERS,
    text: null,
    unshifted: null,
  };
}

const functionKeys = {
  F1: functionKey(1),
  F2: functionKey(2),
  F3: functionKey(3),
  F4: functionKey(4),
  F5: functionKey(5),
  F6: functionKey(6),
  F7: functionKey(7),
  F8: functionKey(8),
  F9: functionKey(9),
  F10: functionKey(10),
  F11: functionKey(11),
  F12: functionKey(12),
};

export const shortcuts = {
  ...navigation,
  ...chords,
  ...symbols,
  ...functionKeys,
};
export type Shortcut = keyof typeof shortcuts;
export const shortcutGroups = {
  Navigation: Object.keys(navigation),
  Shortcuts: Object.keys(chords),
  Symbols: Object.keys(symbols),
  "Function keys": Object.keys(functionKeys),
};

export function isShortcut(name: string): name is Shortcut {
  return Object.hasOwn(shortcuts, name);
}

// Keep the original comma-separated preference. Only known key names are
// accepted, in their saved order, and a name can occur at most once.
export const shortcutStorageKey = "shitty:key-row-shortcuts";
export function loadShortcuts(): Shortcut[] {
  try {
    const saved = window.localStorage.getItem(shortcutStorageKey) ?? "";
    return [...new Set(saved.split(",").filter(isShortcut))];
  } catch {
    return [];
  }
}
