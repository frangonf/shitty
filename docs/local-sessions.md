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

## Android with Termux

Termux owns the shell, home directory and packages. Shitty displays the
live terminal using the same classic grid, keyboard and session switcher
as desktop. An SSH server, SSH credentials and NetBird are unnecessary.

1. Install a trusted [Termux app](https://github.com/termux/termux-app#installation)
   using the `com.termux` package and open it to finish setup. It must
   support background [RUN_COMMAND with standard input](https://github.com/termux/termux-app/wiki/RUN_COMMAND-Intent).
2. In Termux, run `pkg install python`. Set `allow-external-apps=true` in
   `~/.termux/termux.properties` and run `termux-reload-settings`.
3. In Shitty, expand **Local shell with Termux** on the connection screen
   or in **Sessions**, then tap **Open Termux shell**. Grant permission to
   run commands in Termux. If Android does not show the prompt, open
   Shitty's app permissions and look under **Additional permissions**.
4. Use **Sessions** to switch between local and remote terminals.
   Run `exit` or choose **End shell** to close the selected shell.

**Only grant this permission to apps you trust.** The setting enables
external execution for apps with the Termux permission. Such apps can
read and modify your Termux files. To withdraw access, end open shells
and revoke Shitty's permission in Android settings. You can also disable
`allow-external-apps` and reload settings if no other app needs it.

The Android bridge checks the package, its exported command service and
the owner of the required permission. This assumes you installed a trusted
copy of Termux. Shitty sends a bundled Python helper to the explicit
service. Standard input supplies a one-use random capability, separate
from the command arguments. Shitty does not write it to the frontend,
logs or storage. Keep verbose third-party intent logging off.

The helper checks its Android UID and connects once to a temporary
`127.0.0.1` listener in Shitty. Android restricts
[Unix socket connections across app sandboxes](https://android.googlesource.com/platform/system/sepolicy/+/refs/heads/main/private/mls).
The loopback port is reachable by other local apps while opening. Each
side verifies an HMAC-SHA-256 proof covering both fresh challenges.
Shitty closes the listener before returning its proof. The helper starts
the Termux login program on a PTY only after verification. The local
stream carries terminal bytes and dimensions, without transport
encryption. A compromised device or Termux installation is outside this
protection.

Launch times out after 15 seconds. Other apps that connect to the port
cannot end it early or start a shell.
If startup fails, check Python, Termux settings and Android permissions,
then tap the launch action again. If Android stops either app, the local
session ends. Shitty never reconnects or replays input. Shell history
continues to follow your Termux configuration.

On Linux, `mise run verify` runs the bundled helper with `python3` and a
temporary login shell. It exercises authentication, launch cancellation,
frame limits, input, resizing, exit status and teardown. Android package
discovery, permission prompts and background behavior still need device
testing.
