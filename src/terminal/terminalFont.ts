export const TERMINAL_FONT_NAME = "CaskaydiaMono Nerd Font Mono";
export const TERMINAL_FONT_FAMILY = `"${TERMINAL_FONT_NAME}", "Noto Sans Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
export const TERMINAL_FONT_LOAD_TIMEOUT_MS = 3_000;
export const TERMINAL_FONT_SIZE = 16;
export const MIN_TERMINAL_FONT_SIZE = 8;
export const MAX_TERMINAL_FONT_SIZE = 32;
const FONT_SIZE_KEY = "shitty:terminal-font-size";

export function clampFontSize(value: number): number {
  if (!Number.isFinite(value)) return TERMINAL_FONT_SIZE;
  return Math.min(
    MAX_TERMINAL_FONT_SIZE,
    Math.max(MIN_TERMINAL_FONT_SIZE, Math.round(value)),
  );
}

export function loadTerminalFontSize(): number {
  try {
    const stored = window.localStorage.getItem(FONT_SIZE_KEY);
    if (stored && /^\d+$/.test(stored)) return clampFontSize(Number(stored));
  } catch {
    // Storage can be disabled in WebView.
  }
  return TERMINAL_FONT_SIZE;
}

export function saveTerminalFontSize(size: number): void {
  try {
    window.localStorage.setItem(FONT_SIZE_KEY, String(size));
  } catch {
    // Keep using the selected size for this session.
  }
}

export const TERMINAL_FONT_FACES = [
  `normal 400 ${TERMINAL_FONT_SIZE}px "${TERMINAL_FONT_NAME}"`,
  `normal 700 ${TERMINAL_FONT_SIZE}px "${TERMINAL_FONT_NAME}"`,
  `italic 400 ${TERMINAL_FONT_SIZE}px "${TERMINAL_FONT_NAME}"`,
  `italic 700 ${TERMINAL_FONT_SIZE}px "${TERMINAL_FONT_NAME}"`,
] as const;

const FONT_PROBE_TEXT = "M\ue0b0";

interface FontFaceLoader {
  load(font: string, text?: string): Promise<FontFace[]>;
}

export async function waitForTerminalFont(
  fonts: FontFaceLoader | undefined,
): Promise<boolean> {
  if (!fonts) return true;
  let settled = false;
  const loading = Promise.allSettled(
    TERMINAL_FONT_FACES.map((font) => {
      try {
        return fonts.load(font, FONT_PROBE_TEXT);
      } catch {
        return Promise.resolve([]);
      }
    }),
  ).then(() => {
    settled = true;
  });
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(resolve, TERMINAL_FONT_LOAD_TIMEOUT_MS);
    void loading.then(() => {
      clearTimeout(timeout);
      resolve();
    });
  });
  return settled;
}
