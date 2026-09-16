# Terminal renderer invariants

Adapted from the huevish render invariants, retargeted to shitty's
canvas grid renderer and completed-command DOM renderer.

## Render layers

1. **Text grid** — canvas cells derived from decoded snapshots
2. **Cursor** — visibility/position from the snapshot header
3. **Block DOM** (M2) — reflowable logical lines, never for alt screen
4. **Debug/perf overlay** — renderer metrics behind feature flags

## Render phases

Every paint follows the same phases:

1. snapshot decode
2. viewport render-model derivation (runs, spans)
3. paint/commit

## Hot-path rules

- Do not decode or parse anything per cell beyond the fixed layout.
- Do not allocate per cell; build per run.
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

- The rigid grid and completed ShittyUI commands use the bundled CaskaydiaMono
  Nerd Font Mono family. Preserve the complete private-use glyph set and regular, bold,
  italic and bold-italic faces.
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
- Remote mouse tracking takes precedence over local grid scrolling. Completed
  ShittyUI commands own their bounded React scroll container independently.
- The ShittyUI/Terminal selector changes presentation only. Rust continues to
  collect bounded immutable command objects, while Terminal exposes Ghostty's
  complete viewport and classic scrollback. Alternate screen always presents
  the rigid terminal regardless of the selected primary-screen mode.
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
- Rust, not React, owns OSC 133 lifecycle state and immutable block storage.
  Observation is byte-transparent: every original host byte reaches Ghostty.
- Completed ShittyUI commands contain Ghostty-derived logical primary-screen
  output. Alternate-screen cells never enter a command object; when zsh
  integration is disabled or unavailable, the untouched login shell retains
  the complete classic viewport and scrollback.

## Android IME sizing

- Android uses `windowSoftInputMode="adjustNothing"`; the React app shell tracks
  the visual viewport above Gboard so the grid, accessory bar and hidden input
  resize as one layout.
- Android edge-to-edge mode hides only the status bar and permits transient
  system-swipe reveal. Do not hide the navigation bars or IME: the bottom key
  bar and Gboard must retain their system-owned interaction regions.
- Grid changes resize Ghostty and the remote PTY immediately. Concurrent IME
  animation updates are serialized and retain only the latest pending size.
- Keep the hidden textarea at the bottom of the visible app shell. Do not chase
  the terminal cursor with DOM positioning or scroll the Canvas to compensate
  for a stale PTY size (see `docs/learnings/android-ime.md`).

## Practical guidance

- The snapshot format is versioned; bump `version` on any breaking change and
  keep the Rust and TypeScript codecs in the same commit.
- Alt screen means rigid grid, always. Resizes preserve existing cell
  coordinates, blank newly exposed cells and never reflow; the remote PTY is
  notified so the TUI can repaint (see `docs/learnings/renderer-perf.md`).
- Measure decode, derive and paint separately before judging a renderer
  change; use `?debugPaint=1`.
