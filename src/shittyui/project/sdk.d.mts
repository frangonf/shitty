import type { ComponentType } from "react";
import type { JobOutput } from "@shittyui/core";
export interface Job {
  id: string;
  name: string;
  started: number;
  ended: number;
  captured?: true;
  exitCode: number;
  signal?: number;
}
export interface Overview {
  project: string;
  sessions: { id: string; name: string; attached: boolean; task?: boolean }[];
  history?: Job[];
}
export interface Workspace {
  list(): Promise<Overview>;
  transcript(id: string): Promise<JobOutput | null>;
  dispose(): Promise<void>;
}
export function hostWorkspace(link: string): Workspace;
export const PottyPanel: ComponentType<{
  workspace: Workspace;
  sessionId: string;
  observe: boolean;
  onEvent: (e: { type: string; message?: string; readOnly?: boolean }) => void;
}>;
