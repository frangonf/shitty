# Renderer performance learnings

Salvaged from the shitty-experiment (`frangonf/shitty-experiment`,
archived) before the name was reused. These findings shaped the current
grid painter and stay binding for every future renderer.

## Dirty tracking

- Snapshots must clear dirty flags on the **live** terminal state, not a
  copy; otherwise incremental rendering silently degrades to full
  repaints. This was a real blocker, not a theoretical one.
- Per-cell writes mark the touched line dirty; full-screen operations
  (scrolls, clears) mark dirty in O(1), never by touching every row.

## Draw work

- Default blank cells are not turned into draw calls at all; the frame
  default background is one fill.
- Each row owns a fixed slot in the output buffer; prepare-time work
  touches only dirty rows instead of rewriting a flattened full-screen
  buffer.
- Draw-time counts are tracked per row instead of assuming the whole
  grid is active.

## Scrolling

- Scrolling was the weakest parser workload; the second-largest wins
  came from the O(1) dirty marking and preallocating scrollback to the
  configured limit to avoid allocator churn mid-scroll.

## Honesty in benchmarks

- Early "super fast" numbers measured near-no-op work. Benchmarks must
  traverse real cells and measure the actual instance-building path, or
  they will lie to you.

## TUI resize

- Alternate-screen content must never reflow into primary-screen scrollback.
- Clearing the alternate grid before resize was tested and rejected: many TUIs
  repaint incrementally, leaving blank or damaged content. Preserve existing
  cell coordinates, blank only newly exposed cells and notify the remote PTY so
  the application can repaint.
