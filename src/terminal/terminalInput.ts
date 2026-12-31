export type SpecialKeyKind =
  | "arrowUp"
  | "arrowDown"
  | "arrowLeft"
  | "arrowRight"
  | "backspace"
  | "delete"
  | "enter"
  | "escape"
  | "tab"
  | "home"
  | "end"
  | "pageUp"
  | "pageDown"
  | "insert";

export type KeyCode =
  | { kind: SpecialKeyKind }
  | { kind: "character"; value: string }
  | { kind: "function"; value: number };

export type KeyAction = "press" | "release" | "repeat";

export interface KeyModifiers {
  shift: boolean;
  alt: boolean;
  control: boolean;
  meta: boolean;
  capsLock: boolean;
  numLock: boolean;
}

export interface KeyInput {
  code: KeyCode;
  action: KeyAction;
  modifiers: KeyModifiers;
  text: string | null;
  unshifted: string | null;
}

export type MouseAction = "press" | "release" | "motion";
export type MouseButton = "left" | "right" | "middle" | "four" | "five";

export interface MouseInput {
  action: MouseAction;
  button: MouseButton | null;
  x: number;
  y: number;
  modifiers: KeyModifiers;
  anyButtonPressed: boolean;
}

export function pointerMouseButton(
  pointerType: string,
  button: number,
  action: MouseAction,
  buttons = 0,
): MouseButton | null {
  if (pointerType === "touch") return "left";
  if (action === "motion") {
    // Pointer move has button=-1. Ghostty needs a held button for drag mode.
    if (buttons & 1) return "left";
    if (buttons & 2) return "right";
    if (buttons & 4) return "middle";
    return null;
  }
  switch (button) {
    case 0:
      return "left";
    case 1:
      return "middle";
    case 2:
      return "right";
    case 3:
      return "four";
    case 4:
      return "five";
    default:
      return null;
  }
}

export interface ImeTextEdit {
  backspaces: number;
  inserted: string;
}

export const NO_MODIFIERS: KeyModifiers = {
  shift: false,
  alt: false,
  control: false,
  meta: false,
  capsLock: false,
  numLock: false,
};

export function makeKeyInput(
  kind: SpecialKeyKind,
  modifiers: Partial<KeyModifiers> = {},
  action: KeyAction = "press",
): KeyInput {
  return {
    code: { kind },
    action,
    modifiers: { ...NO_MODIFIERS, ...modifiers },
    text: null,
    unshifted: null,
  };
}

export function isPlainEnter({ code, modifiers }: KeyInput): boolean {
  return (
    code.kind === "enter" &&
    !modifiers.shift &&
    !modifiers.control &&
    !modifiers.alt &&
    !modifiers.meta
  );
}

export function makeCharacterInput(
  character: string,
  modifiers: Partial<KeyModifiers> = {},
  action: KeyAction = "press",
): KeyInput {
  const codepoints = Array.from(character);
  if (codepoints.length !== 1) {
    throw new Error("character key input must contain one Unicode codepoint");
  }
  return {
    code: { kind: "character", value: character },
    action,
    modifiers: { ...NO_MODIFIERS, ...modifiers },
    text: character,
    unshifted: character.toLocaleLowerCase(),
  };
}

/** Compare the IME's editable mirror in Unicode codepoints, not UTF-16 units. */
export function diffImeText(before: string, after: string): ImeTextEdit {
  const oldCodepoints = Array.from(before);
  const newCodepoints = Array.from(after);
  let common = 0;
  while (
    common < oldCodepoints.length &&
    common < newCodepoints.length &&
    oldCodepoints[common] === newCodepoints[common]
  ) {
    common += 1;
  }
  return {
    backspaces: oldCodepoints.length - common,
    inserted: newCodepoints.slice(common).join(""),
  };
}

export function keyboardEventToInput(
  event: KeyboardEvent,
  action: KeyAction = event.repeat ? "repeat" : "press",
): KeyInput | null {
  const modifiers: KeyModifiers = {
    shift: event.shiftKey,
    alt: event.altKey,
    control: event.ctrlKey,
    meta: event.metaKey,
    capsLock: event.getModifierState("CapsLock"),
    numLock: event.getModifierState("NumLock"),
  };
  const special: Partial<Record<string, SpecialKeyKind>> = {
    ArrowUp: "arrowUp",
    ArrowDown: "arrowDown",
    ArrowLeft: "arrowLeft",
    ArrowRight: "arrowRight",
    Backspace: "backspace",
    Delete: "delete",
    Enter: "enter",
    Escape: "escape",
    Tab: "tab",
    Home: "home",
    End: "end",
    PageUp: "pageUp",
    PageDown: "pageDown",
    Insert: "insert",
  };
  const specialKind = special[event.key];
  if (specialKind) {
    return makeKeyInput(specialKind, modifiers, action);
  }
  if (/^F(?:[1-9]|1[0-2])$/.test(event.key)) {
    return {
      code: { kind: "function", value: Number(event.key.slice(1)) },
      action,
      modifiers,
      text: null,
      unshifted: null,
    };
  }
  if (
    Array.from(event.key).length === 1 &&
    (event.ctrlKey || event.altKey) &&
    !event.getModifierState("AltGraph")
  ) {
    return makeCharacterInput(event.key, modifiers, action);
  }
  return null;
}
