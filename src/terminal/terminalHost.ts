import type { GridDimensions } from "../connection";
import type { TerminalTheme } from "./appearance";
import type { RendererMetrics } from "./renderMetrics";
import type { Snapshot } from "./snapshot";
import type { KeyInput, MouseInput } from "./terminalInput";

/** One stable object per attachment. A grid alone cannot establish shell history. */
export interface TerminalSource {
  readFrame(metrics: RendererMetrics): Promise<Snapshot>;
  /** Tightly packed RGBA8 from this frame, or an empty buffer if revoked. */
  readImage?: (id: number, generation: string) => Promise<ArrayBuffer>;
  /** Full semantic snapshot or an update retaining history through this item. */
  readFeed?(after: number | null): Promise<unknown>;
}

export interface TerminalDisplay {
  theme: TerminalTheme;
  visible: boolean;
}

/** Semantic input. The host owns mode-aware encoding and the shell owns its buffer. */
export interface TerminalControls {
  key(input: KeyInput): Promise<void>;
  text(text: string): Promise<void>;
  paste(text: string): Promise<void>;
  reuseCommand(text: string, clearDraft: boolean): Promise<void>;
  mouse(input: MouseInput): Promise<void>;
  scroll(deltaRows: number): Promise<void>;
  scrollBottom(): Promise<void>;
  resize(dimensions: GridDimensions): Promise<void>;
  focus(focused: boolean): Promise<void>;
  display(display: TerminalDisplay): Promise<void>;
}

export interface TerminalHost extends TerminalSource {
  /** Omit for an observer, disconnected demo or recorded session. */
  controls?: TerminalControls;
  shareResult?: (text: string) => Promise<void>;
}
