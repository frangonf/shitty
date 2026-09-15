# Terminal renderer invariants

Adapted from the huevish render invariants, retargeted to shitty's
canvas grid renderer and the future block DOM renderer.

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

## Practical guidance

- The snapshot format is versioned; bump `version` on any breaking
  change and keep the Rust and TypeScript codecs in the same commit.
- Alt screen means rigid grid, always. Resizes preserve existing cell
  coordinates, blank newly exposed cells and never reflow; the remote PTY is
  notified so the TUI can repaint (see `docs/learnings/renderer-perf.md`).
- Measure decode, derive and paint separately before judging a renderer
  change; use `?debugPaint=1`.
