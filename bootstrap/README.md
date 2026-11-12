# Shell bootstrap

`zsh.zsh` is the active ShittyUI shell integration for the MVP. After
authentication, the client probes for zsh and starts an instrumented interactive
zsh regardless of the account's configured login shell. The temporary startup
file restores the user's normal `ZDOTDIR`, removes its private mode-0700
bootstrap directory before user code runs, sources the user's normal `.zshrc`,
then installs:

- OSC 133 `A`/`B` markers around `PS1`;
- OSC 133 continuation/input markers around `PS2`;
- OSC 133 `S;lines=<n>` from a ZLE hook, reporting the bounded multiline line
  count without command text;
- OSC 133 `C` from `preexec`, immediately before command execution;
- a status-preserving `precmd` hook that emits OSC 133 `D` and OSC 7;
- a final `precmd` hook that reapplies prompt wrappers after themes dynamically
  replace `PS1` or `PS2`.

Every OSC 133 marker carries a `;shitty=<token>` field from
`SHITTY_OSC133_TOKEN`. `src-tauri/src/ssh/manager.rs` generates a random
128-bit token for the session and `session.rs` passes it to the temporary
startup file, which moves it into a non-exported shell variable and unsets the
environment variable before user configuration runs, so child processes cannot
read it. The Rust observer
honors only markers with the matching token. Applications that emit their own
untagged OSC 133 zones, such as regular-mode Pi messages, cannot change shell
lifecycle state.

The integration preserves existing special and array lifecycle hooks, command
status, prompt configuration and multiline input. It only observes shell
boundaries; terminal bytes continue to reach Ghostty unchanged.

The policy is explicitly guarded by `LAUNCH_ZSH_FOR_SHITTY_UI` in
`src-tauri/src/ssh/session.rs`. Setting it to `false`, or connecting to a host
without zsh, restores the untouched login shell and classic Terminal behavior.
Shell start requests deliberately do not ask the server for a reply because
some supported servers close otherwise; successful startup is inferred from
the normal channel stream.

`bash.sh` remains the tested Bash integration for a future explicit or
automatic shell-selection policy. It is not selected during the zsh-focused
MVP. It sources `~/.bashrc`, wraps `PS1`/`PS2`/`PS0`, and preserves scalar or
array `PROMPT_COMMAND` hooks.

Bash scripts pass ShellCheck and zsh scripts pass `zsh -n` through
`mise run lint:bootstrap`. Runtime behavior is covered by
`scripts/bash-bootstrap.test.ts` and `scripts/zsh-bootstrap.test.ts`.
