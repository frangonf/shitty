# Shell bootstrap

`bash.sh` is the first supported remote-shell integration. The current
Bash-first product policy probes for Bash after authentication and, when it is
available, starts an instrumented Bash regardless of the account's configured
login shell. The script runs before the first prompt, sources the user's normal
`~/.bashrc`, then installs:

- OSC 133 `A`/`B` markers around `PS1`;
- OSC 133 continuation/input markers around `PS2`;
- OSC 133 `C` in `PS0`, immediately before command execution;
- a status-preserving `PROMPT_COMMAND` entry that emits OSC 133 `D` and OSC 7.

The wrapper captures `$?` before doing other work, returns the same status so
existing prompt hooks retain their input status, preserves scalar or array
`PROMPT_COMMAND` values, and is idempotent. A final prompt hook reapplies A/B
wrappers after themes or credential helpers dynamically replace `PS1`/`PS2`. The launch script is copied through
a mode-0600 temporary rcfile and removes that file as soon as Bash reads it.

The policy is explicitly guarded by `LAUNCH_BASH_FOR_BLOCKS` in
`src-tauri/src/ssh/session.rs`; setting it to `false` restores untouched login
shells without changing the block engine. If Bash is unavailable, the client
uses the ordinary login shell with classic Ghostty rendering and scrollback.
Shell start requests deliberately do not ask the server for a reply because
some supported servers close otherwise; successful startup is inferred from
the normal channel stream.

Every shell script here must pass `mise run lint:bootstrap` (ShellCheck). Bash
behavior is also covered by `scripts/bash-bootstrap.test.ts`.
