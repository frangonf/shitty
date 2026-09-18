# Product roadmap

shitty is not trying to differentiate itself through another SSH connection
stack. The secure `russh` session implemented in M1 is sufficient to support
product work and is frozen except for regressions or security fixes.

The product hypothesis is **ShittyUI**: a terminal experience designed around
mobile interaction, where reliable touch and Gboard input combine with
command-oriented objects that make primary-screen shell work readable,
addressable and reusable on a phone while preserving normal terminal and
alternate-screen TUI behavior. See [shitty-ui.md](shitty-ui.md).

## Current focus: differentiating mobile MVP

The initial vertical slice now includes:

1. **Mobile terminal interactions**
   - tap-to-focus Gboard with drag/tap separation;
   - Ghostty-owned touch and wheel scrollback;
   - rigid alternate-screen applications.
2. **Zsh-first shell semantics**
   - a guarded MVP policy that launches integrated zsh from the first prompt
     when available, regardless of the configured login shell, with untouched
     login-shell fallback;
   - byte-transparent OSC 133 observation and Ghostty-owned OSC 7 handling;
   - tolerant command lifecycle recovery for incomplete or repeated markers;
   - the existing Bash integration retained but inactive until shell selection
     or automatic configuration becomes an explicit product feature.
3. **ShittyUI conversation workspace**
   - bounded editing, running, completed and shell-output state extracted in
     Rust through Ghostty grid references and semantic selection;
   - one full-height, reflowable React conversation with a shell-owned composer
     and streamed output;
   - explicit Tab-completion choices, native zsh autosuggestions, multiline
     input and exact-buffer Send behavior;
   - rigid Canvas presentation retained only for Terminal mode,
     alternate-screen applications and compatibility fallback.
4. **Mobile presentation controls**
   - explicit ShittyUI/Terminal selection with a header-only swipe shortcut
     and scrollable key-row settings;
   - a connected top bar that defaults visible in portrait and hidden in
     landscape, with separate persisted orientation preferences;
   - automatic rigid terminal presentation for alternate-screen applications;
   - Android edge-to-edge layout with a transiently revealable hidden status
     bar, while system navigation and Gboard remain untouched.

Automated coverage for the full-height
[ShittyUI conversation workspace](shitty-ui-conversation.md) is complete. The
remaining MVP gate is combined physical Motorola/Gboard acceptance: exact
shell input, completion and suggestion behavior, multiline Send, stable
follow/inspect scrolling, selection/copy and alternate-screen restoration.
Synthetic performance measurement remains deferred until usage identifies a
bottleneck.

## Deferred

Until the ShittyUI mobile experience is proven, do not expand SSH
connection features, authentication methods or transport integration. The
existing SSH path receives only correctness and security fixes.

SSH product work resumes with the later transport phase, alongside mosh. That
phase may include reconnection behavior, connection profiles, additional
credential integrations and transport selection. Multi-session UX, agents,
Kitty images and broader Android keyboard compatibility are also post-MVP.

## Scroll ownership

Scrolling has different owners depending on terminal mode:

- A classic or unsupported primary-screen session scrolls Ghostty's bounded
  viewport. React receives only the visible grid snapshot.
- A shell-integrated primary-screen session uses the full-height React
  ShittyUI feed for editing, running and completed commands. Rust supplies the
  semantic state; React never reconstructs it from frames.
- An alternate-screen application always remains a rigid Canvas2D grid. Its
  gestures are either local terminal controls or remote mouse input; its
  contents never enter the block model.

Ghostty scrollback therefore remains ShittyUI's compatibility path; it is not
temporary React-side history.
