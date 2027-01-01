# ADR-0001: Architecture for the shitty MVP

**Status:** Accepted (supersedes the Alacritty-first draft)
**Date:** 2026-09-15
**Updated:** 2026-12-06

## Context

shitty is a mobile-first SSH terminal. Correct VT behavior, Unicode, resizing,
IME input and ordinary TUI applications come before blocks or agent features.
The useful reference implementations are:

- **Ghostty/libghostty-vt:** the terminal parser, state machine and mode-aware
  input encoders used by the MVP.
- **[Chuchu](https://github.com/jossephus/chuchu)** (MIT): a behavioral
  reference for single-threaded Ghostty ownership, grapheme-aware snapshots,
  Android input and frame coalescing.
- **[Warp](https://github.com/warpdotdev/warp)** (AGPL-3.0-only): a behavioral
  reference for semantic lifecycle edge cases. Warp's production block/grid
  model is substantially larger than this MVP and is intentionally not
  transplanted.
- **huevish** and **shitty-experiment** (ours): renderer invariants,
  dirty-row rendering and high-frequency UI lessons.

The original draft selected `alacritty_terminal` because Ghostty's Android
support had not been validated. `libghostty-vt` now exposes the Rust API the
MVP needs, cross-compiles with the Android NDK, and has been exercised on the
pinned x86_64 Android emulator and the physical ARM64 target.

## Decision

1. **Keep Tauri, React and a Rust-heavy core.** Rust owns SSH transport,
   terminal state, effects and input encoding. React decodes versioned
   snapshots and renders reflowable lines, live primary-screen HTML VT surfaces
   or the rigid Canvas grid; it never parses escape bytes or talks directly to
   the network.
2. **Keep the pinned Ghostty library as VT authority.** Ghostty produces
   render state, PTY replies, title/cwd/bell effects and mode-aware input
   encodings. Kitty graphics require a renderer that can fetch image data.
   The engine starts with storage disabled so an unsupported client never
   answers a graphics probe with a false success.
3. **Own each Ghostty terminal on one dedicated actor thread.** Ghostty
   handles are deliberately `!Send + !Sync`. Bounded channels serialize feed,
   frame, key, text, paste, resize and shutdown messages. The Tokio SSH task
   communicates with the actor rather than placing a terminal in a mutex.
4. **Use async `russh` transport with explicit trust.** The client uses
   bounded channel queues, password or OpenSSH private-key authentication,
   PTY allocation, keepalives, window changes and complete cancellation.
   Unknown and changed host keys block until the user explicitly accepts or
   rejects them; accepted fingerprints are persisted with restrictive file
   permissions. Changed keys are never accepted silently.
5. **Preserve VT ordering at the Rust boundary.** A bounded, chunk-safe OSC
   133 observer reports marker terminator offsets so the actor can apply shell
   lifecycle events between Ghostty writes. It leaves the host bytes intact.
   Ghostty remains the sole VT authority and its callbacks surface
   terminal effects. The observer honors only markers tagged with the session's
   `;shitty=<token>` field, so OSC 133 zones emitted by applications cannot
   mutate shell lifecycle state. OSC 52 clipboard writes are denied by default
   and size bounded. For Kitty images, Ghostty reports the APC start to Rust.
   Rust bounds each wire body to 64 KiB, joins direct uploads per screen,
   checks zlib expansion and PNG dimensions before decoding, and submits
   complete commands to Ghostty. SSH cannot request local file, temporary
   file or shared-memory transfers. The native budgets cap each image at
   4096 pixels per edge and 16 MiB of RGBA (8 MiB on mobile), with 32 MiB
   of pixel storage per screen (12 MiB on mobile). A separate ceiling of
   1024 images and extra frames and 512 placements per screen protects
   against floods of tiny objects. Exhausting metadata clears image storage
   while keeping the terminal and scrollback usable. The engine answers a
   small set of direct feature queries for tested transmission and frame edit
   keys. It ignores graphics probes embedded in other control strings and
   limits image replies independently of cursor and device reports.
6. **Keep the Rust/TypeScript snapshot contract versioned.** Text-only
   frames retain the v1 byte layout. Images require v2. Both versions carry
   grapheme extras, wide/spacer cells, resolved colors and decorations,
   cursor shape, alternate-screen and input modes, wrap semantics, row damage
   and frame sequence. Every frame includes the complete visible grid and
   placement list. The header records the placement count and device cell
   dimensions. A placement gives the image ID, opaque 64-bit generation,
   asset size, crop, viewport geometry, layer and z-order. Pixel data stays
   separate so ordinary frame pulls never retransmit unchanged images.
7. **Use genuinely binary Tauri IPC.** Frame-ready events contain no cell
   payload. React pulls the latest frame through `tauri::ipc::Response` at
   most once per animation frame. Actor-side latest-state-wins coalescing
   bounds work under sustained output. Image reads use the same binary IPC and
   require a session, ID and exact generation from the last published frame.
   A revoked generation returns an empty buffer. During synchronized output
   the actor can retain one additional completed frame and its assets. A
   pending redraw notification disarms animation timers until another pull.
8. **Keep Canvas2D for the rigid terminal grid.** Canvas remains the MVP
   renderer for explicit Terminal, compatibility and alternate-screen content.
   It handles DPR, grapheme clusters, wide-cell spacers, styles, cursor forms
   and dirty rows. Resizing updates both Ghostty and the remote PTY.
   Alternate-screen content never reflows. A separate grouped-run HTML renderer
   may present a live primary-screen VT region inside ShittyUI without replacing
   Ghostty as the emulator. The app bundles all four CaskaydiaMono Nerd Font
   Mono faces so private-use icons remain single-cell on Android and desktop.
   Font loading settles before the first grid measurement, with a bounded
   fallback wait. Canvas paints images below explicit cell backgrounds,
   between backgrounds and glyphs, or above glyphs according to Ghostty.
   The cursor remains the last layer. A per-attachment cache holds only
   visible RGBA surfaces and releases them on deletion, switch or opt-out.
9. **Send semantic input to Rust.** The web layer reports keys, committed
   text, paste and dimensions. Ghostty performs mode-aware byte encoding. A
   hidden textarea provides the Android IME implementation, with Gboard as the
   MVP keyboard target. Android resizes the WebView from its bottom edge using
   keyboard insets. React derives the Ghostty/PTY grid from the measured
   workspace even when ShittyUI does not visibly present Canvas. A small native
   `InputConnection` plugin is permitted only if
   physical Gboard testing exposes WebView composition or deletion failures,
   because it would provide direct access to Android's committed, composing and
   surrounding-text edit operations.
10. **Derive a full ShittyUI conversation from Ghostty.** A named, reversible
    zsh-first MVP policy launches instrumented zsh whenever it is available,
    independent of the account's configured login shell, and emits OSC 133 and
    OSC 7 from the first prompt. Rust tracks command/input/output boundaries
    with Ghostty grid references, exposes one stable editing/running command,
    freezes unwrapped logical output on completion, and serves bounded lifecycle
    history. React presents integrated primary-screen shell state as a
    full-height conversation. Linear output reflows; a running cursor-addressed
    application may use a coordinate-preserving HTML surface sourced from
    decoded Ghostty state inside the same block. React does not infer
    application messages, own terminal editing or parse terminal bytes. Canvas
    remains visible for explicit Terminal mode, alternate-screen applications
    and compatibility fallback. Missing zsh starts the untouched login shell in
    Terminal presentation. The existing Bash integration remains inactive for
    future shell selection. Shell start requests remain reply-free for
    compatibility with servers that close channels on reply-requested starts.
    The detailed contract is specified in
    [shitty-ui-conversation.md](shitty-ui-conversation.md).
11. **Keep ShittyUI and Terminal presentation reversible.** The React header,
    its title-area swipe and the scrollable key-row settings control switch only
    primary-screen view. Rust keeps collecting bounded command objects in
    either mode, Terminal exposes Ghostty's complete classic viewport, and
    alternate-screen applications and visible images temporarily force the
    rigid terminal without changing the selected mode. ShittyUI keeps text
    history and excludes image pixels and placeholder marks. While connected,
    the top bar defaults visible
    in portrait and hidden in landscape, with bounded per-orientation
    preferences stored in the WebView; the disconnected form keeps it visible.
12. **Use native Android status-bar control.** Tauri's generic fullscreen
    operation does not provide Android immersive behavior. The generated
    `MainActivity` is therefore configured reproducibly to hide only the status
    bar, permit transient system-swipe reveal and reapply the policy after focus
    changes. Navigation bars and the IME remain system-owned.
13. **Keep one frontend and one Rust crate.** Split only after measured need.
    Native agent semantics, mosh and further SSH transport work
    remain post-MVP (in-app switching between live sessions via **Sessions**
    and Android's active-session indicator service are implemented; session
    persistence and reconnection remain post-MVP). Generic VT rendering of an agent TUI is
    terminal compatibility, not native agent integration.

## Security boundaries

- Host-key verification is TOFU with explicit approval and changed-key
  warnings.
- Passwords and SSH-key passphrases remain runtime-only. Explicitly saved private
  keys use Android Keystore auth-per-use encryption; React receives only saved
  metadata, and native unlock is available only through Rust's connection path.
  Credentials are never logged and are zeroized where practical. See
  [SSH key storage](ssh-keys.md). The
  [saved-server/key-management plan](server-key-management.md) implemented the
  single native vault (`ServerVault`), opt-in saved passwords and passphrases,
  legacy key migration, and lock-free `Server bookmarks`; generated Ed25519 keys
  and remote key installation remain planned.
- Clipboard writes from remote hosts are denied by default.
- Terminal and transport queues are bounded to preserve backpressure.
- The webview has an explicit content security policy; remote title and cwd
  data are rendered as text only.

## Consequences

- Building `libghostty-vt` requires the pinned Zig toolchain in addition to
  Rust and the Android NDK.
- One native thread per active terminal is the correct ownership cost for the
  current Ghostty API.
- Full self-contained frames cost more bandwidth than deltas, but simplify
  recovery and allow the consumer to skip stale frames safely.
- WebView IME behavior remains the largest device-specific product risk.
  Gboard is the MVP acceptance target; Samsung Keyboard and SwiftKey coverage
  is deferred until after the MVP.
- The M1 SSH implementation is sufficient for product development. Until the
  ShittyUI mobile experience is proven, transport and authentication work is
  limited to correctness or security fixes and the narrow
  [saved-server/key-management exception](server-key-management.md); broader
  SSH work resumes alongside mosh.
- ShittyUI's internal block layer cannot distort the terminal model.
  Primary-screen command objects and live VT surfaces must coexist with real
  Ghostty scrollback, while alternate screens remain a rigid Canvas grid. Old
  redraw frames are not fabricated into history.

## Milestones

- **M0 (complete):** toolchain, quality gates and a binary demo render
  pipeline.
- **M1 (complete):** Ghostty actor, snapshot v1, Canvas renderer, semantic
  keyboard/IME path, secure russh lifecycle and Android deployment.
- **M2 (current MVP):** touch interaction, Gboard activation, classic Ghostty
  scrollback, shell bootstrap, OSC 133 lifecycle, the full-height ShittyUI
  conversation workspace and a live primary-screen HTML VT surface proven with
  regular-mode Pi.
- **Implemented parallel slice (vault & bookmarks):** device-authenticated saved
  server profiles, opt-in saved passwords/passphrases, legacy key migration,
  and lock-free `Server bookmarks`; generated Ed25519 keys and remote
  public-key installation remain planned in [the unified plan](server-key-management.md).
- **Implemented parallel slice (sessions):** in-app **Sessions** switcher and
  Android active-session indicator notification.
- **Implemented terminal compatibility:** direct Kitty images and bounded
  Canvas2D composition for SSH. Physical device acceptance remains open.
- **Post-MVP:** widgets, native agent semantics, persistent zmx
  session UX, mosh and further SSH transport/reconnection work.
