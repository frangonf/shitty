import type { ComponentType } from "react";
import type { ResultSource, Overview } from "@shittyui/potty";
export interface Workspace extends ResultSource {
  list(): Promise<Overview>;
  dispose(): Promise<void>;
}
export function hostWorkspace(link: string): Workspace;
export const PottyPanel: ComponentType<{
  workspace: Workspace;
  sessionId: string;
  observe: boolean;
  onEvent: (e: { type: string; message?: string; readOnly?: boolean }) => void;
}>;
