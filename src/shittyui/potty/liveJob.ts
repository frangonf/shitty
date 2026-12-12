import type { TaskResult } from "@shittyui/core";
import { projectScreen, screenText, type Screen } from "./screen";

export type Key = {
  type: "key";
  code: string;
  action: "press" | "release" | "repeat";
  mods: number;
  text?: string;
};
export interface MouseRequest {
  type: "mouse";
  x: number;
  y: number;
  button: "left" | "middle" | "right" | "up" | "down" | "none";
  action: "press" | "release" | "motion";
  mods: number;
}
type Request =
  | Key
  | MouseRequest
  | { type: "focus"; focused: boolean }
  | { type: "input" | "paste"; text: string }
  | { type: "resize"; cols: number; rows: number }
  | { type: "kill" };
export type Delivery =
  | { type: "snapshot"; sequence: number; snapshot: Screen }
  | { type: "exit"; exitCode: number }
  | {
      type: "completed";
      exitCode: number;
      text: string | null;
      truncated: boolean;
    }
  | { type: "signal"; signal: number }
  | { type: "notice" | "error"; message: string }
  | { type: "ready" };
export interface Controller {
  send(action: Request): boolean;
  detach(): Promise<void>;
}
export type OpenPty = (
  command: string,
  receive: (event: Delivery) => void,
) => Promise<Controller>;

export class LiveJob {
  #view: ReturnType<typeof projectScreen> | null = null;
  #listeners = new Set<() => void>();
  #controller: Controller | undefined;
  #pending: Request[] = [];
  #closed = false;
  #linear = false;
  #stopping = false;
  #size: Extract<Request, { type: "resize" }> | undefined;
  #started = performance.now();
  #resolve!: (result: TaskResult) => void;
  readonly done = new Promise<TaskResult>((resolve) => {
    this.#resolve = resolve;
  });
  readonly #notice: (message: string) => void;
  constructor(
    command: string,
    open: OpenPty,
    notice: (message: string) => void,
  ) {
    this.#notice = notice;
    void open(command, this.#receive)
      .then((controller) => {
        if (this.#closed) {
          void controller.detach();
          return;
        }
        this.#controller = controller;
        if (this.#stopping) this.stop();
        else {
          if (this.#size) this.send(this.#size);
          for (const action of this.#pending) this.send(action);
        }
        this.#pending = [];
      })
      .catch((e: unknown) => this.#finish({ error: String(e) }));
  }
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  frame = () => this.#view;
  lastScreen() {
    return this.#linear ? undefined : screenText(this.#view);
  }
  #finish(result: TaskResult) {
    if (this.#closed) return;
    this.#closed = true;
    this.#controller = undefined;
    this.#pending = [];
    this.#resolve(this.#stopping ? { error: "Stopped by user." } : result);
  }
  #receive = (event: Delivery) => {
    if (this.#closed) return;
    switch (event.type) {
      case "snapshot":
        this.#view = projectScreen(event.snapshot, event.sequence);
        for (const listener of this.#listeners) listener();
        break;
      case "signal":
      case "completed":
      case "exit":
        this.#linear = event.type === "completed" && event.text !== null;
        this.#finish({
          stdout: event.type === "completed" ? (event.text ?? "") : "",
          stderr: "",
          outputTruncated:
            this.#linear && event.type === "completed" && event.truncated,
          exitCode: event.type === "signal" ? null : event.exitCode,
          signal: event.type === "signal" ? event.signal : null,
          durationMs: Math.round(performance.now() - this.#started),
        });
        break;
      case "error":
        this.#finish({ error: event.message });
        break;
      case "notice":
        this.#notice(event.message);
        break;
    }
  };
  resize(cols: number, rows: number) {
    if (this.#size?.cols === cols && this.#size.rows === rows) return;
    this.#size = { type: "resize", cols, rows };
    if (this.#controller) this.send(this.#size);
  }
  send(action: Request) {
    if (this.#closed || (this.#stopping && action.type !== "kill")) return;
    if (!this.#controller) {
      if (this.#stopping) return;
      if (
        this.#pending.length >= 64 ||
        ("text" in action && (action.text?.length ?? 0) > 65536)
      ) {
        this.#notice("Terminal is starting. Input queue full.");
        return;
      }
      this.#pending.push(action);
      return;
    }
    try {
      this.#controller.send(action);
    } catch (e) {
      this.#notice(String(e));
    }
  }
  stop() {
    this.#stopping = true;
    this.send({ type: "kill" });
  }
}
