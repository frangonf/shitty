# Renderer performance learnings

## Reproduce the baseline

Run `mise run bench:terminal` with the project dependencies installed.
Set `CHROME` to a Chromium executable if Playwright cannot find its browser.
Save stdout to a JSON file for comparison on the same host and power profile.
The benchmark runs offline after the tools and dependencies are available.
It uses synthetic output and never reads a session.

For each workload the native development build feeds Ghostty 32 warmup
updates and times 160 more. The browser decodes and paints eight of those
frames in a loop with the bundled font, warming up for 16 frames and
measuring 160 animation frames. A separate pixel check compares the first
incremental change against a complete repaint. This caught an accent that
crossed a row boundary when the baseline was measured with capitals alone.

### Linux x86-64 sample, 2026-12-31

Times are p95 milliseconds. The small grid uses a pixel ratio of 2.5
and the large grid uses 1. Both use headless desktop Chromium.

| Grid   | Workload | Dirty rows |  Feed | Snapshot | Encode | Decode | Paint | Frame interval |
| ------ | -------- | ---------: | ----: | -------: | -----: | -----: | ----: | -------------: |
| 40×28  | Edit     |          1 | 0.005 |     0.69 |   0.22 |   0.05 |  0.18 |          16.85 |
| 40×28  | Scroll   |         28 | 0.011 |     0.87 |   0.32 |   0.04 |  1.98 |          16.94 |
| 40×28  | Repaint  |         28 | 0.041 |     0.88 |   0.31 |   0.04 |  5.73 |          20.93 |
| 120×42 | Edit     |          1 | 0.020 |     3.46 |   1.37 |   0.05 |  0.37 |          18.59 |
| 120×42 | Scroll   |         42 | 0.020 |     2.80 |   0.93 |   0.05 | 10.54 |          17.90 |
| 120×42 | Repaint  |         42 | 0.112 |     3.29 |   1.37 |   0.04 |  8.43 |          16.78 |

The small and large grids encoded 18,468 and 81,412 bytes per frame.
Their estimated RGBA canvas buffers were 5.05 and 3.63 MiB. Across the six
runs, post-GC JavaScript heap was 1.27–1.37 MiB and Linux process RSS was
4.75–5.99 MiB. The JSON reports warm and end samples separately.
RSS includes the native harness and retained frames, carries allocator state
between workloads and is unavailable outside Linux. Heap excludes canvas and
GPU allocations.

Feed, Snapshot and Encode come from an unoptimized Rust build, so do not
weigh them against Decode and Paint. With `cargo run --release` the same
harness on the same host took 0.09–0.52 ms at p95 for Snapshot and under
0.04 ms for Encode. The JSON names the profile in `nativeProfile`.

Paint times measure JavaScript drawing calls. Rasterization can finish
later. The frame interval includes browser scheduling. Timings exclude
network, Tauri IPC and React. Compare stages separately. These measurements
cannot establish Android WebView performance or whole-app memory use.

## Earlier findings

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
