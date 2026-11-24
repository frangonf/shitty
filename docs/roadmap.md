# Product roadmap

**Updated:** 2026-11-24

shitty is not trying to differentiate itself through another SSH connection
stack. The secure `russh` session implemented in M1 is sufficient to support
product work. Changes are limited to regressions, security fixes and the narrow
saved-server/key-management exception below.

The product hypothesis is **ShittyUI**: a mobile VT-to-UI translation layer.
Reliable touch and Gboard input combine with reflowable linear output and live
HTML terminal regions that keep coordinates for cursor-addressed state and
reflow cursor-hidden frames, so primary-screen shell work and interactive
applications remain readable, addressable and usable on a phone. Rust and
Ghostty interpret terminal state; React renders decoded contracts. See
[shitty-ui.md](shitty-ui.md).

## Current focus: differentiating mobile MVP

The differentiating MVP consists of the implemented foundation and its
remaining proving slice:

1. **Mobile terminal interactions**
   - tap-to-focus Gboard with drag/tap separation;
   - Ghostty-owned touch and wheel scrollback;
   - rigid alternate-screen applications.
2. **Zsh-first shell semantics**
   - a guarded MVP policy that launches integrated zsh from the first prompt
     when available, regardless of the configured login shell, with untouched
     login-shell fallback;
   - byte-transparent OSC 133 observation scoped to the session integration
     token, plus Ghostty-owned OSC 7 handling;
   - tolerant command lifecycle recovery for incomplete or repeated
     session-tagged markers;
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
   - Android edge-to-edge layout with a native [status bar and keyboard policy](learnings/android-ime.md);
   - Terminal as the initial view, with a saved **Default view** preference.
5. **Live primary-screen VT blocks and final MVP proof**
   - render a running primary-screen application as a live HTML surface inside
     its stable ShittyUI block, keeping coordinates for cursor-addressed state
     and reflowing a cursor-hidden frame one line per terminal row;
   - reflow ordinary linear output while preserving rows and columns for the
     mutable region until PTY resize lets the application repaint;
   - launch regular-mode Pi from the ShittyUI composer, complete a real coding
     turn with Gboard and exit back to the exact feed position;
   - retain fullscreen Pi and all alternate-screen applications as rigid Canvas
     fallback.

Automated coverage for the full-height
[ShittyUI conversation workspace](shitty-ui-conversation.md), deterministic Pi
VT replay and grouped HTML live surface is complete. The remaining MVP work is
combined Motorola/Gboard acceptance: shell composition, stable follow/inspect
scrolling, selection/copy, live Pi input and redraw, resize, exit restoration
and alternate-screen fallback. The proving journey is
[regular-mode Pi inside ShittyUI](pi-mvp-acceptance.md). Decode, derive and DOM
commit measurements remain the basis for renderer optimization rather than
speculation.

## Approved narrow exception: saved servers and keys

Android supports private-key import and [Saved servers](ssh-keys.md), with one
device-authenticated vault unlock and optional saved passwords or key
passphrases. Legacy saved keys migrate into the vault when used in a saved profile.

The [key management plan](server-key-management.md) covers the remaining work:
Rust-generated Ed25519 keys, public-key management and confirmed remote installation.

## Live SSH sessions

Open and switch between independent connections from **Sessions** while the app
runs. Android can minimize the app and show an active-session notification.
Connections end when the app process exits.

## Deferred

Beyond that exception, do not expand SSH connection features, authentication
methods or transport integration until the ShittyUI mobile experience is proven.
The existing SSH path receives correctness and security fixes.

Broader SSH product work resumes with the later transport phase, alongside mosh.
That phase may include reconnection behavior, persistent zmx session UX,
additional credential integrations and transport selection.
Native agent semantics, Kitty images and broader Android
keyboard compatibility are also post-MVP. zmx remains documented as the local
PTY and VT-probing tool used during Pi research, not an MVP product dependency.
The MVP renders regular-mode Pi generically from decoded VT state inside one
running block; parsing Pi JSON/RPC into native message and tool objects is not
required.

## Scroll ownership

Scrolling has different owners depending on terminal mode:

- A classic or unsupported primary-screen session scrolls Ghostty's bounded
  viewport. React receives only the visible grid snapshot.
- A shell-integrated primary-screen session uses the full-height React
  ShittyUI feed for editing, running and completed commands. Rust supplies both
  lifecycle state and decoded terminal state. Linear output reflows; the
  active cursor-addressed region remains a coordinate-preserving HTML surface,
  and a cursor-hidden frame reflows one line per terminal row.
  React never parses bytes or reconstructs history from old frames.
- An alternate-screen application always remains a rigid Canvas2D grid for the
  MVP. Its gestures are either local terminal controls or remote mouse input;
  its cells never become ShittyUI history.

Ghostty scrollback therefore remains ShittyUI's compatibility path; it is not
temporary React-side history.
