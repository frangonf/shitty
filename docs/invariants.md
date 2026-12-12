# Terminal renderer invariants

Adapted from the huevish render invariants, retargeted to shitty's rigid
Canvas renderer, reflowable ShittyUI output and live primary-screen HTML VT
surfaces.

## Render layers

1. **ShittyUI conversation DOM** — integrated primary-screen editing, running
   and completed blocks, including reflowable lines and the active live VT
   surface
2. **Rigid text grid** — Canvas cells for Terminal, compatibility and alternate
   screen
3. **Cursor** — derived from Rust-owned terminal state and rendered inside the
   active HTML surface or rigid Canvas, never invented by React
4. **Debug/perf overlay** — renderer metrics behind feature flags

## Render phases

Rigid-grid paints follow snapshot decode, render-model derivation and Canvas
paint. Live VT blocks follow snapshot decode, grouped-run derivation and DOM
commit. ShittyUI commits versioned lifecycle and terminal snapshots supplied by
Rust. React never derives command lifecycle or parses VT from grid cells.

During synchronized output (DEC 2026), Rust defers frame pulls until the
redraw finishes or the hold times out. If a new hold starts before the last
completed frame was pulled, keep one completed grid available. A newer
unheld frame supersedes that grid and must include its damage.

## Hot-path rules

- Do not decode or parse anything per cell beyond the fixed layout.
- Do not allocate or mount one DOM node per cell; build grouped style runs.
- Skip blank cells whose background equals the frame default; the frame
  default is painted once per paint as a single rect.
- Branch on header flags (cursor, alt screen) once per frame, not per
  cell.
- Do not mix transport, snapshot decoding and painting in the same
  function path.
- Do not change the canvas DOM shape per frame beyond data updates.
- Keep flag reads (`rendererFlags`) out of the per-frame path; resolve
  them at mount.

## Font metrics

- The rigid grid and ShittyUI conversation use the bundled CaskaydiaMono Nerd
  Font Mono family. Preserve the complete private-use glyph set and regular,
  bold, italic and bold-italic faces.
- Settle font loading before the first Canvas measurement so the remote PTY and
  renderer agree on cell dimensions. A stalled or failed WebView font load must
  fall back after a bounded wait rather than block terminal access.
- Use the Nerd Font Mono variant: icon glyphs must remain one terminal cell.
  Keep ligatures disabled and retain a system monospace fallback stack.

## Viewport ownership

- Ghostty owns bounded classic scrollback. Snapshot v1 contains only its
  current visible viewport; React must never reconstruct history from old
  frames.
- A vertical grid drag sends row deltas to Ghostty. A tap activates terminal
  input, and movement beyond the tap threshold must not summon Gboard.
- Remote mouse tracking takes precedence over local grid scrolling. The
  full-height ShittyUI conversation owns its React scroll container
  independently. Live primary-screen surfaces must define gesture ownership
  without sending one drag both to the feed and the remote application.
- Dynamic primary-screen applications are not identified from process names or
  interpreted as application-specific messages. Their decoded VT state is
  rendered generically inside the active block. Linear rows may reflow, while
  cursor-addressed mutable rows retain terminal coordinates until resize lets
  the remote application repaint. A cursor-hidden primary-screen frame reflows
  one line per terminal row; the coordinate-preserving grid returns when the
  cursor is visible.
- Retain only real Ghostty scrollback and current terminal state. Erased rows,
  menus, spinners and intermediate redraw frames never become fabricated
  ShittyUI history.
- The ShittyUI/Terminal selector (`Default view` in Settings for new sessions) changes presentation only. Rust continues to
  collect a bounded semantic feed with one mutable editing/running command and
  immutable completed commands, while Terminal exposes Ghostty's complete
  viewport and classic scrollback. Alternate screen always presents the rigid
  terminal regardless of the selected primary-screen mode. **Appearance**
  offers System, Dark and Light. Android debug builds offer **E-ink** on
  BOOX hardware and preserve existing E-ink preferences. All choices persist
  through `shitty:renderer:eInk` and stay independent of the BOOX refresh
  trials.
- The horizontal mode gesture is limited to the header. Do not claim content or
  Android edge gestures needed by terminal scrolling, remote mouse input,
  selection, system navigation or transient system bars.
- While connected, the top bar defaults visible in portrait and hidden in
  landscape; the disconnected form keeps it visible. Detect physical layout
  orientation independently of the Gboard-sized visual viewport, keep separate
  per-orientation overrides, and keep settings as the final item after `^C` in
  the horizontally scrolling terminal keys.
- Settings overlays the terminal instead of resizing it. Only changing top-bar
  visibility resizes Ghostty and the remote PTY.
- Sending key, text or paste input returns classic scrollback to live output.
- Rust, not React, owns OSC 133 lifecycle state, mutable active capture and
  immutable completed storage. Observation is byte-transparent: every original
  host byte reaches Ghostty. The observer honors only OSC 133 markers tagged
  with the session's `;shitty=<token>` field, so zones written by full-screen
  applications stay out of lifecycle state.
- Integrated ShittyUI presents editing, running and completed primary-screen
  blocks as one conversation and does not visibly present Canvas underneath.
  A running block may contain a live HTML VT surface. Ghostty remains active and
  correctly sized even while its Canvas is hidden.
- ShittyUI blocks contain Ghostty-derived logical output and, while active,
  decoded cursor-addressed terminal state. Alternate-screen cells never enter
  ShittyUI history; when zsh integration is disabled or unavailable, the
  untouched login shell retains the complete classic viewport and scrollback.
- Feed scrolling has explicit following and inspecting states. New output must
  not move a user who is inspecting history; jump-to-live and terminal input
  deliberately resume following.

## Android IME sizing

- Android requests `windowSoftInputMode="adjustResize"` for inset delivery.
  The activity keeps the WebView inside the system bar and display cutout
  insets and applies the animated bottom IME inset. It passes the remaining
  insets to the WebView. The header stays below the system bar while the grid,
  accessory bar and hidden input resize as one layout.
- Android 15 keeps the status bar visible to prevent a white strip in the
  camera cutout area when Gboard opens. Live SSH sessions also keep the status
  bar visible for their notification. Other Android versions use transient
  swipe reveal when there are no active sessions. Android manages the
  navigation bars and IME.
- Workspace size changes resize Ghostty and the remote PTY immediately, even
  when ShittyUI hides the Canvas. Concurrent IME animation updates are
  serialized and retain only the latest pending size.
- Keep the hidden textarea at the bottom of the visible app shell. Do not chase
  the terminal cursor with DOM positioning or scroll the Canvas to compensate
  for a stale PTY size (see `docs/learnings/android-ime.md`).

## Practical guidance

- The sanitized regular-mode Pi VT fixture in `test-fixtures/vt` replays
  through `GhosttyEngine` and produces a versioned decoded snapshot for Rust
  and TypeScript tests. Treat that fixture as the renderer specification and
  add behavior through failing tests first.
- Record frame/revision/run counts and decode, derive and DOM commit timings
  without logging cell text, command text, output, cwd or raw terminal bytes.
- The snapshot format is versioned; bump `version` on any breaking change and
  keep the Rust and TypeScript codecs in the same commit.
- Alt screen means rigid Canvas grid for the MVP, always. Resizes preserve
  existing cell coordinates, blank newly exposed cells and never reflow; the
  remote PTY is notified so the TUI can repaint (see
  `docs/learnings/renderer-perf.md`).
- A primary-screen live VT region may use HTML, but remains coordinate-preserving
  where the application addresses the cursor. Responsiveness comes from PTY
  resize and remote repaint, not from browser text reflow.
- Measure decode, derive and paint separately before judging a renderer
  change; use `?debugPaint=1`.
