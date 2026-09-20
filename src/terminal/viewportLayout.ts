export interface TerminalViewport {
  height: number;
  top: number;
}

export function resolveTerminalViewport(
  viewport: Pick<VisualViewport, "height" | "offsetTop"> | null,
  innerHeight: number,
): TerminalViewport {
  return viewport
    ? {
        height: Math.max(1, Math.round(viewport.height)),
        top: Math.max(0, Math.round(viewport.offsetTop)),
      }
    : { height: Math.max(1, Math.round(innerHeight)), top: 0 };
}
