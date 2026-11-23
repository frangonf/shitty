# ShittyUI product definition

ShittyUI is the user-facing name of shitty's mobile VT-to-UI translation
layer. “Command block” remains an internal lifecycle term; product controls and
user documentation call the experience **ShittyUI**.

## Goal

ShittyUI should translate trustworthy terminal state into a mobile interface.
Ordinary shell commands become durable, reflowable objects instead of anonymous
scrollback rows. A primary-screen interactive application remains one live
command object whose cursor-addressed VT state is rendered faithfully as HTML.
Users can inspect old work and return to the live terminal without losing
correctness.

The differentiator is not decorative cards or application-specific parsing. It
is a generic mobile presentation layer over terminal state: Rust and Ghostty
interpret VT, while React renders decoded logical output and live grid regions.

## Product principles

1. **Commands are lifecycle containers.** Editing, running and completed
   commands keep stable identity, while a running command may contain either
   reflowable output or a live terminal surface.
2. **Terminal state is useful material.** Linear output must be easy to select,
   copy, navigate, collapse and reuse. Cursor-addressed state must remain
   interactive and faithful instead of being flattened into misleading text.
3. **The live terminal stays live.** Input continues to the remote application;
   ShittyUI must not introduce a second shell or TUI editor.
4. **Terminal correctness wins.** Host bytes still reach Ghostty unchanged.
   Rust owns VT interpretation, shell lifecycle, mutable state and bounded
   history; React only presents decoded contracts.
5. **Geometry follows terminal behavior.** Linear primary-screen output may
   reflow. Live cursor-addressed regions preserve rows and columns until PTY
   resize lets the application repaint. Alternate-screen applications remain
   rigid Canvas grids for the MVP.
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

The current implementation provides the full-height conversation workspace.
Editing, running and completed commands share one chronological DOM feed,
output streams into the running command and the remote zsh prompt appears as a
shell-owned composer. A running primary-screen command renders from the
decoded terminal snapshot: a visible cursor keeps terminal coordinates as
HTML, and a cursor-hidden frame reflows one line per terminal row. The
primary-screen Canvas stays measured but hidden in
integrated ShittyUI and remains the complete Terminal, alternate-screen and
compatibility presentation.

The interaction layer includes touch selection and copy, collapse, safe command
reuse, multiline composition, explicit Tab-completion choices and native zsh
autosuggestions. Send always executes zsh's current buffer; Right Arrow remains
the explicit suggestion-acceptance action. Native touch scrolling handles
history, with one contextual jump-to-latest/new-output affordance while
inspecting. The complete contract and remaining physical Motorola/Gboard
acceptance checklist are specified in
[shitty-ui-conversation.md](shitty-ui-conversation.md).

The fixture-backed generic live primary-screen VT surface is implemented inside
the active block. The remaining combined MVP proof runs
[regular-mode Pi inside ShittyUI](pi-mvp-acceptance.md) without Pi-specific
semantics. Ordinary output reflows, Pi's cursor-hidden frames reflow one line
per terminal row from the decoded snapshot, and fullscreen Pi remains the
alternate-screen Canvas fallback. The journey still needs physical validation
of Gboard input, resize and exact feed restoration after Pi exits. zmx remains
the documented local VT-probing tool; persistent sessions and reconnect UX
belong to the later transport milestone with mosh. Saved server profiles and
key management have a separate, narrowly approved
[connection-UX plan](server-key-management.md); they do not restore terminal
sessions or change this workspace contract.

Renderer optimization remains measurement-led, and SSH expansion beyond that
exception stays deferred until physical acceptance proves the ShittyUI MVP.

## Non-goals

ShittyUI does not parse escape bytes in React, replace Ghostty as the terminal
emulator, retain erased frames as fabricated history, reflow cursor-addressed
or alternate-screen regions, infer application semantics, put credentials in
conversation state, or make every shell look integrated. It should fail transparently to a correct
terminal rather than fabricate command boundaries or content meaning.
