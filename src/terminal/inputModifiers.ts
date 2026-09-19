import type { KeyModifiers } from "./terminalInput";

export interface SplitModifiedText {
  /** Codepoint that should be sent as a key press carrying the modifiers. */
  key: string | null;
  /** Remaining text to send as plain input. */
  rest: string;
}

/**
 * Android soft keyboards cannot hold Ctrl/Alt/Shift while another key is
 * pressed, so the key bar arms a sticky modifier instead. That modifier has to
 * apply to the next character the IME inserts into the terminal, not only to
 * the key bar's own keys: Ctrl+P means tapping Ctrl and then typing p.
 */
export function splitModifiedText(
  text: string,
  modifiers: KeyModifiers,
): SplitModifiedText {
  const armed = modifiers.control || modifiers.alt || modifiers.shift;
  const codepoints = Array.from(text);
  if (!armed || codepoints.length === 0) {
    return { key: null, rest: text };
  }
  const [key, ...remaining] = codepoints;
  return { key: key ?? null, rest: remaining.join("") };
}
