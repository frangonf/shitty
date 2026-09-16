# Product roadmap

shitty is not trying to differentiate itself through another SSH connection
stack. The secure `russh` session implemented in M1 is sufficient to support
product work and is frozen except for regressions or security fixes.

The product hypothesis is a terminal designed around mobile interaction:
reliable touch and Gboard input, useful scrollback, and command-oriented blocks
that make primary-screen shell output readable and navigable on a phone while
preserving normal terminal and alternate-screen TUI behavior.

## Current focus: differentiating mobile MVP

The initial vertical slice now includes:

1. **Mobile terminal interactions**
   - tap-to-focus Gboard with drag/tap separation;
   - Ghostty-owned touch and wheel scrollback;
   - rigid alternate-screen applications.
2. **Bash-first shell semantics**
   - a guarded policy that launches integrated Bash from the first prompt when
     available, regardless of the configured login shell, with ordinary-shell
     fallback;
   - byte-transparent OSC 133 observation and Ghostty-owned OSC 7 handling;
   - tolerant command lifecycle recovery for incomplete or repeated markers.
3. **Completed command blocks**
   - bounded immutable logical primary-screen output extracted in Rust through
     Ghostty grid references and semantic output selection;
   - reflowable React blocks for completed commands;
   - the live command and alternate screen retained on Canvas2D.
4. **Mobile presentation controls**
   - explicit block/classic-terminal selection with a header-only swipe
     shortcut and scrollable key-row settings;
   - a connected top bar that defaults visible in portrait and hidden in
     landscape, with separate persisted orientation preferences;
   - automatic rigid terminal presentation for alternate-screen applications;
   - Android edge-to-edge layout with a transiently revealable hidden status
     bar, while system navigation and Gboard remain untouched.

The next MVP work is selection/copy and navigation for command output,
rendering-performance measurement, and physical Motorola/Gboard acceptance of
the combined block workflow, including icon-heavy Neovim screens rendered with
the bundled CaskaydiaMono Nerd Font Mono family.

## Deferred

Until the block-based mobile experience is proven, do not expand SSH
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
- A shell-integrated primary-screen session uses the React block list for
  completed command history.
- An alternate-screen application always remains a rigid Canvas2D grid. Its
  gestures are either local terminal controls or remote mouse input; its
  contents never enter the block model.

Ghostty scrollback therefore remains the compatibility path after blocks land;
it is not temporary React-side history.
