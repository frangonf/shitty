# Terminal sessions

The native registry assigns a fresh ID and a Ghostty actor to each terminal.
A session driver starts its environment, exchanges bytes and resize events
with the actor, and responds to cancellation. The registry publishes the
connecting and disconnected states, reports startup and runtime errors,
closes the actor and removes the ID. The frontend sends input through the
same per-session queue when switching between terminals.

SSH and Mosh use the remote driver. Host verification precedes credentials
for both. Forwarding, key provisioning, workspace termination, Pi and Potty
need a live authenticated SSH connection. A terminal ID alone grants none
of these capabilities. Mosh releases SSH after its bootstrap.

## Linux and macOS

Choose **Open local shell** on the connection screen or in **Sessions**.
Each press starts a new interactive login shell as your current desktop
account, in its home directory. The shell can read and modify your files
with your usual permissions. It receives a controlling PTY, a standard
system search path, account, locale and terminal settings, and selected
desktop display settings. Shitty does not copy the full app environment
into the child. Your login scripts still run and can set other variables.

Local shells use the classic Terminal in all builds. **Sessions** lets
you switch between a running shell and remote connections. Use `exit` or
**End shell** to close the terminal. Closing the PTY sends a hangup and
Shitty reaps its child. Programs that deliberately detach can survive.
A running program can leave input unread while its output continues. The
terminal closes with an error if unread input exceeds 8 MiB.
Shell history follows your normal shell configuration. Shitty does not
save transcripts or reopen shells when you launch the app.

The native suite opens two independent PTYs, checks controlling-terminal
access and resizing, and checks exit and forced teardown. With Vim and
`xterm-256color` terminfo installed, run the editor smoke test on Linux
with the following command.

```sh
mise exec -- jdix dev -- cargo test --manifest-path src-tauri/Cargo.toml --locked --lib session::local::desktop -- --include-ignored
```

On macOS, omit `jdix dev --`. The smoke test edits an unsaved buffer,
checks the editor's size after a window change, and returns to the shell.
