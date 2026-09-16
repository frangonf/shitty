# Product roadmap

shitty is not trying to differentiate itself through another SSH connection
stack. The secure `russh` session implemented in M1 is sufficient to support
product work and is frozen except for regressions or security fixes.

The product hypothesis is a terminal designed around mobile interaction:
reliable touch and Gboard input, useful scrollback, and command-oriented blocks
that make primary-screen shell output readable and navigable on a phone while
preserving normal terminal and alternate-screen TUI behavior.

## Current focus: differentiating mobile MVP

Work in this order:

1. **Mobile terminal interactions**
   - tap the terminal to summon Gboard;
   - distinguish taps from vertical scroll gestures;
   - expose Ghostty's retained scrollback through touch and wheel navigation;
   - keep alternate-screen applications on the rigid terminal grid.
2. **Shell semantics**
   - bootstrap supported remote shells;
   - collect OSC 133 command boundaries and OSC 7 working directories without
     changing the byte stream consumed by Ghostty.
3. **Blocks**
   - retain flat logical primary-screen output in Rust;
   - render completed commands as reflowable React blocks;
   - keep the live command and alternate screen on Canvas2D;
   - validate that the resulting workflow is materially better on a phone.
4. **MVP polish**
   - navigation, selection and copy for command output;
   - bounded history and measured rendering performance;
   - physical Motorola/Gboard acceptance coverage.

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
