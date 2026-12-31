const namedKeys = {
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
  ShiftLeft: "shiftLeft",
  ShiftRight: "shiftRight",
  ControlLeft: "controlLeft",
  ControlRight: "controlRight",
  AltLeft: "altLeft",
  AltRight: "altRight",
  MetaLeft: "metaLeft",
  MetaRight: "metaRight",
  CapsLock: "capsLock",
  NumLock: "numLock",
  Numpad0: "numpad0",
  Numpad1: "numpad1",
  Numpad2: "numpad2",
  Numpad3: "numpad3",
  Numpad4: "numpad4",
  Numpad5: "numpad5",
  Numpad6: "numpad6",
  Numpad7: "numpad7",
  Numpad8: "numpad8",
  Numpad9: "numpad9",
  NumpadEnter: "numpadEnter",
  NumpadMultiply: "numpadMultiply",
  NumpadDivide: "numpadDivide",
  NumpadDecimal: "numpadDecimal",
  NumpadSubtract: "numpadSubtract",
  NumpadAdd: "numpadAdd",
  NumpadEqual: "numpadEqual",
  NumpadSeparator: "numpadSeparator",
  NumpadLeft: "numpadLeft",
  NumpadRight: "numpadRight",
  NumpadUp: "numpadUp",
  NumpadDown: "numpadDown",
  NumpadHome: "numpadHome",
  NumpadEnd: "numpadEnd",
  NumpadInsert: "numpadInsert",
  NumpadDelete: "numpadDelete",
  NumpadPageUp: "numpadPageUp",
  NumpadPageDown: "numpadPageDown",
  NumpadBegin: "numpadBegin",
  ScrollLock: "scrollLock",
  Pause: "pause",
  PrintScreen: "printScreen",
} as const;
export type SpecialKeyKind = (typeof namedKeys)[keyof typeof namedKeys];

export type KeyCode =
  | { kind: SpecialKeyKind }
  | { kind: "character"; value: string }
  | { kind: "function"; value: number };

export type KeyAction = "press" | "release" | "repeat" | "tap";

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
    (code.kind === "enter" || code.kind === "numpadEnter") &&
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
  const lower = character.toLowerCase();
  return {
    code: { kind: "character", value: character },
    action,
    modifiers: { ...NO_MODIFIERS, ...modifiers },
    text: character,
    // Rust accepts a single Unicode scalar. Lowercasing İ expands to two.
    unshifted: Array.from(lower).length === 1 ? lower : character,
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

export function isModifier(input: KeyInput): boolean {
  return /^(?:(?:shift|control|alt|meta)(?:Left|Right)|capsLock|numLock)$/.test(
    input.code.kind,
  );
}

// The physical key, unshifted layout character and typed text can differ.
// Only infer shifted punctuation when the ANSI pair matches the DOM code.
const punctuation = new Map([
  ["Backquote", "`~"],
  ["Minus", "-_"],
  ["Equal", "=+"],
  ["BracketLeft", "[{"],
  ["BracketRight", "]}"],
  ["Backslash", "\\|"],
  ["Semicolon", ";:"],
  ["Quote", "'\""],
  ["Comma", ",<"],
  ["Period", ".>"],
  ["Slash", "/?"],
]);

function layoutKey(
  event: KeyboardEvent,
  modifiers: KeyModifiers,
  action: KeyAction,
) {
  const input = makeCharacterInput(event.key, modifiers, action);
  const digit = /^Digit([0-9])$/.exec(event.code)?.[1];
  const letter = /^Key([A-Z])$/.exec(event.code)?.[1]?.toLowerCase();
  const pair = digit
    ? digit + ")!@#$%^&*("[Number(digit)]
    : punctuation.get(event.code);
  const base = letter ?? pair?.[0];
  if (base) {
    input.code = { kind: "character", value: base };
    if (event.shiftKey && pair?.[1] === event.key) input.unshifted = base;
  }
  return input;
}

export function keyboardEventToInput(
  event: KeyboardEvent,
  action: KeyAction = event.repeat ? "repeat" : "press",
): KeyInput | null {
  if (
    event.isComposing ||
    event.keyCode === 229 ||
    event.key === "Dead" ||
    event.key === "Process" ||
    event.key === "Unidentified" ||
    event.key === "AltGraph" ||
    event.getModifierState("AltGraph")
  )
    return null;
  const modifiers: KeyModifiers = {
    shift: event.shiftKey,
    alt: event.altKey,
    control: event.ctrlKey,
    meta: event.metaKey,
    capsLock: event.getModifierState("CapsLock"),
    numLock: event.getModifierState("NumLock"),
  };
  let name = event.key;
  if (/^(Shift|Control|Alt|Meta)$/.test(name)) {
    name +=
      event.code?.endsWith("Right") || event.location === 2 ? "Right" : "Left";
  } else if (event.code?.startsWith("Numpad")) {
    if (
      /^(Arrow(Left|Right|Up|Down)|Home|End|Insert|Delete|PageUp|PageDown)$/.test(
        name,
      )
    ) {
      name = "Numpad" + name.replace("Arrow", "");
    } else if (name === "Clear") name = "NumpadBegin";
    else name = event.code === "NumpadComma" ? "NumpadSeparator" : event.code;
  }
  if (Object.hasOwn(namedKeys, name)) {
    const key = makeKeyInput(
      namedKeys[name as keyof typeof namedKeys],
      modifiers,
      action,
    );
    if (Array.from(event.key).length === 1) key.text = event.key;
    return key;
  }
  if (/^F(?:[1-9]|1[0-9]|2[0-5])$/.test(event.key)) {
    return {
      code: { kind: "function", value: Number(event.key.slice(1)) },
      action,
      modifiers,
      text: null,
      unshifted: null,
    };
  }
  if (Array.from(event.key).length === 1)
    return layoutKey(event, modifiers, action);
  return null;
}
