// The private Potty packages are absent from normal checkouts and CI. Declare
// only the parts this repository uses. tsconfig.app.json maps them all here.
import type { ComponentType, CSSProperties } from "react";
import type { Overview, ResultSource } from "../project/index";
import type { Controller, Key as KeyRequest } from "./liveJob";
import type { Screen } from "./screen";

// @potty/session
export type Event =
  | { type: "ready"; sessionId: string; readOnly: boolean }
  | { type: "snapshot"; sequence: number; snapshot: Screen; sessionId: string }
  | { type: "error" | "notice"; message: string }
  | { type: "exit"; exitCode: number; signal?: number };
export type Listener = (event: Event) => void;
export interface Attachment extends Controller {
  sessionId: string;
}
/** The part of a workspace that the Potty panel needs. */
export interface PanelWorkspace {
  open(
    options: { sessionId?: string; observe?: boolean },
    receive: Listener,
  ): Promise<Controller>;
}
export interface Workspace extends PanelWorkspace, ResultSource {
  list(): Promise<Overview>;
  create(receive: Listener, options?: { name?: string }): Promise<Attachment>;
  watch(id: string, receive: Listener): Promise<Attachment>;
  dispose(): Promise<void>;
}
interface Provider {
  dispose(): Promise<void>;
}
export function sessions(provider: Provider): Workspace;
export function hostWorkspace(link: string): Workspace;

// @potty/react
export const PottyPanel: ComponentType<{
  workspace: PanelWorkspace;
  sessionId: string;
  observe?: boolean;
  style?: CSSProperties;
  onEvent?: Listener;
}>;

// @potty/engine. The VT modules pass through without being inspected here.
interface Size {
  cols: number;
  rows: number;
}
export interface Engine {
  feed(bytes: Uint8Array): void;
}
export function makeAdapter(
  vt: Record<
    "CellFlags" | "Key" | "KeyAction" | "installEffects" | "pasteText",
    unknown
  >,
): (terminal: unknown, size: Size) => Engine;

// @potty/pty
export function ptyProvider(options: {
  project: string;
  createTerminal(size: Size): Engine;
  spawn(size: Size): Promise<Pty>;
}): Provider;

// @potty/input
declare const input: {
  keyEvent: (event: KeyboardEvent) => KeyRequest | null;
};
export default input;

// @vt/browser, @vt/effects and @vt/paste
export const Ghostty: { fromInstance(instance: WebAssembly.Instance): unknown };
export const CellFlags: unknown;
export const Key: unknown;
export const KeyAction: unknown;
export const installEffects: unknown;
export const pasteText: unknown;

// unkernel/web
interface Pty {
  resize(cols: number, rows: number): void;
  close(): Promise<void>;
}
export function checkSupport(): Promise<{ ok: boolean; problems: string[] }>;
export function createKernel(options: {
  worker: boolean;
  kernel: string;
  cpus: number;
  memoryMiB: number;
}): Promise<{
  spawn(
    command: string,
    args: string[],
    options: Size & { env: Record<string, string> },
  ): Promise<Pty>;
  exec(
    command: string,
    args: string[],
    options: { input: string },
  ): Promise<{ exitCode: number | null }>;
  stop(): Promise<void>;
}>;
