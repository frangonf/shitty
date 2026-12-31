import type { TerminalInput } from "@potty/session";
import type { CommandShell } from "@potty/session/guest";
import type { TaskResult } from "@shittyui/core";

export interface ResultNote {
  status?: string;
  message: string;
}

interface Completion {
  task: TaskResult;
  note?: ResultNote;
  cwd?: string;
  ended?: boolean;
}

const unavailable = {
  disabled: "Capture was off.",
  nonlinear: "Terminal output could not be captured as plain text.",
  ambiguous:
    "Output may have multiple writers. Capture is unavailable for the rest of this guest.",
  unknown: "No reliable completion was received.",
};

// One submission owns its input, even when the SDK reuses the same terminal.
export class LiveJob {
  readonly terminal;
  readonly done: Promise<Completion>;
  #shell: CommandShell;
  #id: string | undefined;
  #notice: (message: string) => void;
  #stopped = false;
  #closed = false;

  constructor(
    shell: CommandShell,
    script: string,
    capture: boolean,
    notice: (message: string) => void,
  ) {
    this.#shell = shell;
    this.terminal = shell.terminal;
    this.#notice = notice;
    this.done = this.#run(script, capture);
  }

  async #run(script: string, capture: boolean): Promise<Completion> {
    let off: (() => void) | undefined;
    try {
      off = this.#shell.onCommand((event) => {
        if (event.type === "started") this.#id = event.id;
      });
      const result = await this.#shell.run(
        script,
        capture ? { capture: true } : undefined,
      );
      if (result.outcome === "unknown" || result.id !== this.#id) {
        void this.#shell.dispose();
        return {
          task: { error: "" },
          ended: true,
          note: {
            status: this.#stopped ? "Guest stopped" : "Outcome unknown",
            message: unavailable.unknown,
          },
        };
      }
      const { output, exitCode, cwd, durationMs } = result;
      const task: TaskResult = {
        stdout: output.kind === "text" ? output.text : "",
        stderr: "",
        outputTruncated: output.kind === "text" && output.truncated,
        exitCode,
        signal: null,
        durationMs: Math.round(durationMs),
      };
      const message =
        output.kind === "unavailable"
          ? unavailable[output.reason]
          : output.text === ""
            ? "No output."
            : "";
      if (result.outcome === "interrupted")
        this.#notice("Command interrupted.");
      return message ? { task, cwd, note: { message } } : { task, cwd };
    } catch (reason) {
      // The SDK rejects invalid or unavailable submissions before dispatch.
      return {
        task: { error: "" },
        note: {
          status: "Not started",
          message:
            reason instanceof Error ? reason.message : "Command rejected.",
        },
      };
    } finally {
      this.#closed = true;
      this.#id = undefined;
      off?.();
    }
  }

  send(action: TerminalInput) {
    if (this.#closed || this.#stopped) return false;
    try {
      if (
        (action.type === "resize" ||
          (this.#id && this.terminal.commandId === this.#id)) &&
        this.terminal.send(action)
      )
        return true;
    } catch {
      // Refused or invalid input must never be replayed.
    }
    this.#notice("Terminal input was not accepted.");
    return false;
  }

  interrupt() {
    if (this.#closed || this.#stopped) return;
    if (
      !this.#id ||
      this.terminal.commandId !== this.#id ||
      !this.#shell.interrupt()
    )
      this.#notice("Interrupt was not accepted.");
  }

  stop() {
    if (this.#closed || this.#stopped) return;
    this.#stopped = true;
    void this.#shell.dispose();
  }
}
