export interface TerminalViewport {
  height: number;
  top: number;
}

export interface TerminalPanelState {
  width: number;
  fullHeight: number;
  panelHeight: number;
}

export interface TerminalPanelMeasurement {
  width: number;
  height: number;
  panelHeight: number;
  keyboardCapable: boolean;
}

/** Ignore small height wobble when deciding whether an IME is covering the app. */
export const KEYBOARD_SHRINK_TOLERANCE_PX = 48;

/**
 * The terminal grid must not change size while the Android IME opens and
 * closes: resizing the remote PTY makes full-screen applications repaint and
 * move what the reader is looking at. Freeze the panel at its keyboard-closed
 * height while the viewport is shrunk, and reset on rotation or a real resize.
 */
export function resolveTerminalPanel(
  state: TerminalPanelState | null,
  measurement: TerminalPanelMeasurement,
): TerminalPanelState {
  if (!state || state.width !== measurement.width) {
    return {
      width: measurement.width,
      fullHeight: measurement.height,
      panelHeight: measurement.panelHeight,
    };
  }
  const fullHeight = Math.max(state.fullHeight, measurement.height);
  const keyboardShrunk =
    measurement.keyboardCapable &&
    measurement.height < state.fullHeight - KEYBOARD_SHRINK_TOLERANCE_PX;
  return {
    width: measurement.width,
    fullHeight,
    panelHeight: keyboardShrunk ? state.panelHeight : measurement.panelHeight,
  };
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
