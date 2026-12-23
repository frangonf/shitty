// The private Potty checkout supplies the React panel, PTY ownership, VT adapter
// and session protocol. Only this optional build resolves these imports.
import { sessions } from "@potty/session";
import type { Attachment, PanelWorkspace, Workspace } from "@potty/session";
import { ptyProvider } from "@potty/pty";
import { makeAdapter, type Engine } from "@potty/engine";
import { Ghostty, CellFlags, Key, KeyAction } from "@vt/browser";
import { installEffects } from "@vt/effects";
import { pasteText } from "@vt/paste";
import { createKernel, checkSupport } from "unkernel/web";
import input from "@potty/input";
import type { Delivery, OpenPty } from "./liveJob";
import { ShellStream, Transcript } from "./shellStream";

export interface Guest {
  openPty: OpenPty;
  workspace: PanelWorkspace;
  readonly sessionId: string;
  readonly directory: string;
  dispose(): Promise<void>;
}
interface Shell {
  workspace: Workspace;
  lease: Attachment;
  nonce: string;
}
interface Command {
  receive: (event: Delivery) => void;
  /** Set when the shell reports that the command began. */
  transcript?: Transcript;
  result?: Extract<Delivery, { type: "completed" }>;
}

export const keyEvent = input.keyEvent;
export { PottyPanel } from "@potty/react";

export async function openGuest(): Promise<Guest> {
  const support = await checkSupport();
  if (!support.ok) throw new Error(support.problems.join(" "));
  const vt = await WebAssembly.compileStreaming(fetch("/ghostty.wasm"));
  const terminal = makeAdapter({
    CellFlags,
    Key,
    KeyAction,
    installEffects,
    pasteText,
  });
  const vm = await createKernel({
    worker: true,
    kernel: new URL("/unkernel.wasm", location.href).href,
    cpus: 1,
    memoryMiB: 384,
  });
  // Only the guest owns a shell. Its private prompt record carries status and
  // directory across submissions. No command names or display text are matched.
  const encoder = new TextEncoder();
  const id = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
  let shell: Shell | undefined;
  let active: Command | undefined;
  let directory = "";
  let status = 0;
  let disposed = false;

  async function connect(): Promise<Shell> {
    const nonce = id();
    let ready!: () => void;
    let failed!: (reason: Error) => void;
    const prompt = new Promise<void>((resolve, reject) => {
      ready = resolve;
      failed = reject;
    });
    let started = false;
    const stream = new ShellStream(
      nonce,
      () => {
        if (!active) return;
        active.transcript = new Transcript();
        // Start the live view at the origin, independent of the previous TUI.
        engine?.feed(encoder.encode("\x1bc"));
      },
      (code, cwd) => {
        directory = cwd;
        status = code;
        started = true;
        if (active?.transcript && !active.result) {
          active.result = {
            type: "completed",
            exitCode: code,
            text: active.transcript.finish(),
            truncated: active.transcript.truncated,
          };
        }
      },
    );
    let engine: Engine | undefined;
    const workspace = sessions(
      ptyProvider({
        project: "Browser Linux",
        createTerminal(size) {
          const created = terminal(
            Ghostty.fromInstance(new WebAssembly.Instance(vt, {})),
            size,
          );
          engine = created;
          return {
            ...created,
            feed(bytes) {
              stream.push(bytes, (part) => {
                if (active && !active.result) active.transcript?.append(part);
                created.feed(part);
              });
            },
          };
        },
        spawn: ({ cols, rows }) =>
          vm.spawn("/bin/sh", ["-c", "stty -echo; exec /bin/sh -i"], {
            cols,
            rows,
            env: { TERM: "xterm-256color" },
          }),
      }),
    );
    const lease = await workspace.create(
      (event) => {
        if (event.type === "exit" || event.type === "error") {
          failed(new Error("Guest shell closed during startup."));
          const current = active;
          shell = undefined;
          directory = "";
          active = undefined;
          current?.receive(event);
          return;
        }
        // Let the provider flush the prompt's terminal replies before writing
        // the next command. Otherwise a cursor query may consume its prefix.
        if (event.type === "snapshot" && started) ready();
        if (!active?.transcript) return;
        active.receive(event);
        // The SDK validates and publishes the final screen after each PTY read.
        if (event.type === "snapshot" && active.result) {
          const { receive, result } = active;
          active = undefined;
          receive(result);
        }
      },
      { name: "Browser Linux" },
    );
    const timeout = setTimeout(
      () => failed(new Error("Guest shell didn't become ready.")),
      8000,
    );
    try {
      // Keep PS1 local so nested shells cannot finish the outer command.
      lease.send({
        type: "input",
        text:
          "unset PS1; PS1=$(printf '\\036" +
          nonce +
          ":$?:$PWD\\037'); readonly PS1\r",
      });
      await prompt;
      return { workspace, lease, nonce };
    } catch (reason) {
      await workspace.dispose();
      throw reason;
    } finally {
      clearTimeout(timeout);
    }
  }

  try {
    shell = await connect();
    return {
      get directory() {
        return directory;
      },
      get sessionId() {
        return shell?.lease.sessionId ?? "";
      },
      // Potty's native panel can temporarily display the very same PTY. Keep a
      // single controller and release just the observer when the panel closes.
      workspace: {
        async open({ sessionId }, receive) {
          const current = shell;
          if (!current || current.lease.sessionId !== sessionId)
            throw Error("Shell closed.");
          const watcher = await current.workspace.watch(sessionId, receive);
          return {
            detach: () => watcher.detach(),
            send: (event) =>
              active?.transcript !== undefined &&
              current === shell &&
              current.lease.send(event),
          };
        },
      },
      async openPty(command, receive) {
        if (disposed || active) throw Error("Shell unavailable.");
        if (!shell) shell = await connect();
        const { lease, nonce } = shell;
        // Deliver arbitrary multiline input as data over guest stdin, never as
        // live keystrokes or interpolated wrapper code. The shell opens the file
        // once and immediately unlinks it, then executes in its current scope.
        const path = "/tmp/.shittyui-" + id();
        const script =
          "command /bin/stty echo\ncommand /bin/rm -f " +
          path +
          "\ncommand printf '\\036" +
          nonce +
          ":begin\\037'\n(exit " +
          status +
          ")\n" +
          command +
          "\n";
        const staged = await vm.exec(
          "/bin/sh",
          ["-c", 'umask 077; set -C; cat > "$1"', "sh", path],
          { input: script },
        );
        if (staged.exitCode !== 0)
          throw Error("Could not prepare command in the guest.");
        const current: Command = { receive };
        active = current;
        if (!lease.send({ type: "input", text: ". " + path + "\r" })) {
          active = undefined;
          throw Error("Guest shell closed.");
        }
        return {
          send(event) {
            if (current !== active || current.result) return false;
            return lease.send(event);
          },
          async detach() {},
        };
      },
      async dispose() {
        disposed = true;
        await shell?.workspace.dispose();
        await vm.stop();
      },
    };
  } catch (reason) {
    await vm.stop();
    throw reason;
  }
}
