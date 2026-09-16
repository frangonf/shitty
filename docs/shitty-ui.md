# ShittyUI product definition

ShittyUI is the user-facing name of shitty's command-oriented primary-screen
experience. “Command block” remains an internal implementation term; product
controls and user documentation call the experience **ShittyUI**.

## Goal

ShittyUI should make remote shell work understandable and manipulable on a
phone. A command, its working directory, completion status and logical output
form one durable object instead of becoming anonymous rows in terminal
scrollback. Users should be able to inspect old work and return to the live
prompt without losing terminal correctness.

The differentiator is not decorative cards around terminal text. It is a
mobile command workspace built on trustworthy shell and terminal semantics.

## Product principles

1. **Commands are objects.** Completed commands have stable identity and clear
   command, output, directory and status boundaries.
2. **Output is useful material.** ShittyUI output must become easy to select,
   copy, navigate, collapse and reuse instead of remaining a passive picture.
3. **The live shell stays live.** The active command remains a real terminal;
   ShittyUI must not introduce a second editable shell model.
4. **Terminal correctness wins.** Host bytes still reach Ghostty unchanged.
   Rust owns shell semantics and immutable history; React only presents it.
5. **TUIs stay terminals.** Alternate-screen applications always use the rigid
   Canvas grid and never become ShittyUI history.
6. **Compatibility is explicit.** Terminal presentation and untouched-shell
   startup remain available when ShittyUI integration cannot be established.
7. **Mobile interaction is primary.** Every interaction must work with touch,
   limited vertical space and Gboard before desktop convenience is considered.

## MVP shell contract

Zsh is the only active ShittyUI shell integration during the MVP. After SSH
authentication, shitty probes for zsh and launches an instrumented interactive
zsh from the first prompt, independently of the account's configured login
shell. The integration sources the user's normal `.zshrc`, preserves prompt
and lifecycle hooks, and emits OSC 133 and OSC 7 boundaries without rewriting
terminal output.

Keeping one shell contract lets the product develop and validate ShittyUI
behavior without hiding incompatible semantics behind an unreliable automatic
abstraction. The existing Bash integration remains in the repository for a
future explicit or automatic shell-selection policy, but it is inactive during
the MVP. If zsh is unavailable, shitty starts the untouched login shell and
uses classic Terminal behavior.

## Current and next experience

The current implementation provides bounded, immutable, reflowable completed
commands alongside the live terminal, with reversible ShittyUI/Terminal
presentation. Physical Motorola and Gboard acceptance is complete and current
real-world performance is satisfactory.

The next milestone makes those command objects interactive:

1. touch-friendly selection and copy for commands, output and whole results;
2. focused previous/next command navigation and an immediate jump to the live
   prompt;
3. command reuse by placing an old command into the live prompt for editing,
   never by executing it automatically.

Synthetic performance work and broad SSH expansion are deferred until actual
usage identifies a bottleneck or the ShittyUI MVP is proven.

## Non-goals

ShittyUI does not parse escape bytes in React, replace Ghostty scrollback,
reflow alternate-screen applications, persist credentials, or make every shell
look integrated. It should fail transparently to a correct terminal rather
than fabricate command boundaries.
