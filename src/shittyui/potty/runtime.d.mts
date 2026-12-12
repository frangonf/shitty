import type { ComponentType, CSSProperties } from "react";

import type { Key, OpenPty } from "./liveJob";
export function keyEvent(event: KeyboardEvent): Key | null;
export interface Guest {
  openPty: OpenPty;
  workspace: object;
  sessionId: string;
  readonly directory: string;
  dispose(): Promise<void>;
}
export function openGuest(): Promise<Guest>;
export const PottyPanel: ComponentType<{
  workspace: object;
  sessionId: string;
  style: CSSProperties;
  onEvent: (event: {
    type: string;
    message?: string;
    exitCode?: number;
  }) => void;
}>;
