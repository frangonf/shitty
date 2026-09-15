//! M2: the block/semantic layer.
//!
//! Turns the [`crate::osc::OscEvent`] stream into Warp-style blocks:
//!
//! * `BlockGrid` — one command grid + one output grid per block, frozen
//!   on `CommandStart` / `CommandFinished` (the Warp preexec/precmd
//!   mapping of OSC 133 C/D).
//! * Flat logical-line storage — unwrapped lines are the source of truth,
//!   visual rows are derived. This makes resize reflow and the mobile
//!   reflowable-DOM renderer the same code path, instead of scraping
//!   wrap flags off a live grid.
//! * Alt-screen sessions never enter the block model: the renderer keeps
//!   the rigid grid for them. Resizes preserve existing cells rather than
//!   reflowing them into primary-screen history, then let the remote TUI
//!   repaint incrementally.
//!
//! Reference implementation: Warp's `warp_terminal` model (AGPL-3.0,
//! same license as this repo — copy freely, attribute honestly).
