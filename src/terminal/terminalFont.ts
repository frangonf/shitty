export const TERMINAL_FONT_NAME = "CaskaydiaMono Nerd Font Mono";
export const TERMINAL_FONT_FAMILY = `"${TERMINAL_FONT_NAME}", "Noto Sans Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
export const TERMINAL_FONT_LOAD_TIMEOUT_MS = 3_000;
export const TERMINAL_FONT_SIZE = 16;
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
