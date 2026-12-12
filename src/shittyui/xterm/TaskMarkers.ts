import type { IMarker, ITerminalAddon, Terminal } from "@xterm/xterm";
import { TaskFeed, type FeedIdentity, type TaskResult } from "@shittyui/core";

/** One addon per terminal attachment. The host supplies command boundaries and results. */
export class TaskMarkers implements ITerminalAddon {
  readonly #feed: TaskFeed;
  readonly #marks = new Map<number, IMarker>();
  #terminal: Terminal | null = null;
  #disposed = false;
  constructor(identity: FeedIdentity) {
    this.#feed = new TaskFeed(identity);
  }
  activate(terminal: Terminal) {
    if (this.#disposed || this.#terminal)
      throw Error("Task markers already used");
    this.#terminal = terminal;
  }

  /** Call after earlier writes have drained and before displaying this job. */
  start(command: string, directory: string | null = null) {
    const terminal = this.#terminal;
    if (!terminal) throw Error("No active terminal");
    const view = this.#feed.start(command, directory);
    const retained = new Set(view.items.map((item) => item.id));
    for (const [id, marker] of this.#marks) {
      if (!retained.has(id) || marker.isDisposed) {
        marker.dispose();
        this.#marks.delete(id);
      }
    }
    if (terminal.buffer.active.type === "normal") {
      const marker = terminal.registerMarker();
      if (marker) this.#marks.set(view.items.at(-1)!.id, marker);
    }
    return view;
  }
  finish(id: number, result: TaskResult) {
    if (!this.#terminal) throw Error("No active terminal");
    return this.#feed.finish(id, result);
  }

  reveal(id: number) {
    const marker = this.#marks.get(id);
    const terminal = this.#terminal;
    if (
      !terminal ||
      terminal.buffer.active.type !== "normal" ||
      !marker ||
      marker.isDisposed ||
      marker.line < 0
    )
      return false;
    terminal.scrollToLine(marker.line);
    return true;
  }

  dispose() {
    this.#disposed = true;
    this.#terminal = null;
    for (const marker of this.#marks.values()) marker.dispose();
    this.#marks.clear();
  }
}
