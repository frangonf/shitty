# Pi OSC 133 zone collision and primary-screen TUI presentation

Investigation of the block churn observed while running regular-mode Pi inside
ShittyUI, plus the presentation question it raises: should a running
primary-screen TUI be a delimited command block, or a first-class session
surface?

- Investigated: 2026-09-19, branch `feat/live-vt-html-renderer`, build
  `a08d718`, Motorola G85 5G (`malmo`), Android WebView DevTools over adb.
- Pi source: a local clone of the `pi` repository at `36b60d2e`.
- ShittyUI source references are relative to this repository.

**Status (2026-09-20):** The primary fixes landed on the
`feat/live-vt-html-renderer` branch and merged with PR #13. See
[Fix plan and landing status](#fix-plan-and-landing-status) for the landing
commits and the items that remain open.

## TL;DR

1. The churn has a single, confirmed root cause: **Pi emits OSC 133 `A`/`B`/`C`
   zone markers for its own rendered messages**. The shitty OSC observer maps
   `C` to "shell command started", so every Pi message boundary completes the
   running block with an unknown status and starts a new one, and each
   completion snapshots the whole visible Pi screen into the new block.
2. Redraws do not create blocks directly, but each message render does, and
   each block carries a near-duplicate full-screen snapshot. The live HTML
   surface already renders the current frame; the semantic block layer is
   duplicating state it does not own. A single primary-screen TUI session
   produced ~98 completed blocks.
3. The fix is a trust boundary, not more heuristics: OSC 133 is a shared,
   unauthenticated namespace. ShittyUI's integration should mark its own
   events with a per-session token and ignore untagged markers (Pi's), or the
   engine should only honor markers while the outer shell owns the foreground
   process group.
4. Presentation: a running primary-screen TUI should own one session surface
   that can expand to the full available viewport ("app focus"), instead of
   living as a small card plus duplicated completion snapshots. Alternate
   screen stays on Canvas.

## What was actually observed on the device

Method: `adb exec-out screencap`, `uiautomator`, and a WebView DevTools
attachment (`webview_devtools_remote_<pid>` over `adb forward`) evaluating DOM
state and dispatching trusted key/text events.

- One `pi --tui-mode regular` session grew the feed from 32 articles at first
  attach to 38 while nominally idle, to **80 during a single assistant turn**,
  and to **99 at Pi exit**. A later single `echo` added exactly one block.
- The DOM showed a repeating pattern: an empty
  `(command unavailable) | exit unknown` card followed by a card whose body
  was a full copy of Pi's screen (startup banner, transcript, `— ▪ Working ———`,
  editor, footer). The pattern repeated ~45 times.
- Command identity fragmented: the only block with the command text
  (`pi --tui-mode regular`) reported `exit unknown`; the block carrying the
  real `exit 0` reported `(command unavailable)`.
- The live surface itself was healthy: correct styles, cursor cell, wide
  characters, and cell geometry (`repeat(41, 10px)` × `repeat(23, 20px)`).
- `cursorInfo: null` and `reflowableLineCount: 0`: no cursor in the decoded
  snapshot means `trimLiveVtModelToCursor` is a no-op, so the hybrid
  "reflow above the cursor" model never engages for Pi; the whole 41×23 grid
  renders rigidly.
- Screenshots: `/tmp/journey/00…29.png` on the investigating machine (not
  committed; they contain terminal content).

## ShittyUI code paths involved

1. Frame pipeline (already correct): Rust decodes VT state and publishes frame
   revisions; `src/App.tsx` pulls them, `deriveLiveVtModel` groups cells into
   runs, and `LiveVtSurface` re-renders the current grid. This is the one live
   surface and it needs no block boundary.
2. Semantic pipeline (the failure): `parse_semantic_event` in
   `src-tauri/src/osc/observer.rs` maps `OSC 133;C` to
   `SemanticEvent::CommandStart`. `GhosttyEngine::handle_command_start` in
   `src-tauri/src/engine/ghostty.rs` treats a repeated `C` while executing as
   "finish the previous block with unknown status, then start a new block", and
   `GhosttyEngine::finish_execution` snapshots the region from the stored
   output anchor to the current cursor into the completed block. `OSC 133;A`
   and `B` map to prompt start and input.

So each marker burst from Pi produces: finish-with-unknown → new block;
repeated bursts produce alternating empty and full-screen blocks.

## Pi code paths that emit the markers

Pi renders OSC 133 semantic zones around its own messages in regular mode:

- `packages/coding-agent/src/modes/interactive/components/user-message.ts`
  defines `OSC133_ZONE_START = "\x1b]133;A\x07"`,
  `OSC133_ZONE_END = "\x1b]133;B\x07"`, and
  `OSC133_ZONE_FINAL = "\x1b]133;C\x07"`, and its `render()` wraps the rendered
  lines with start/end+final.
- `.../assistant-message.ts` does the same for assistant messages **without
  tool calls** (messages with tool calls skip the markers).
- `packages/tui/src/tui-alt-screen.ts` strips those prefixes before writing
  (it consumes them for zone navigation), so fullscreen Pi does not leak them.
- `packages/tui/src/tui-main-screen.ts` (regular mode) writes rendered lines
  verbatim; nothing strips OSC 133 there. Streaming re-renders the assistant
  message, so the marker-carrying line is rewritten repeatedly.

Pi's intent is terminal-side message zones (iTerm2-style). ShittyUI's
integration happens to use the same protocol for shell lifecycle, so the two
overlap and shitty cannot tell them apart.

## Answering "are we blindly adding blocks per redraw?"

Not literally per redraw: blocks are created by OSC 133 `C`. But the practical
effect matches the suspicion. Pi re-renders its message components as it
streams, each render re-emits `A`/`B`/`C`, each `C` completes the running block
with a full-screen snapshot, and the feed accumulates duplicates of state the
live surface is already displaying. There is also no "append the delta"
contract for a running TUI at the block layer: `finish_execution` captures the
anchor-to-cursor region, which is the whole visible screen mid-session.

## Why the earlier zmx probe did not catch this

The zmx investigation checked alternate-screen, mouse, resize, and redraw
behavior. It did not inspect OSC 133 semantics, and zmx replays bytes
transparently, so the markers passed through unexamined.

## Secondary findings from the same session

1. **IME mirror desync (input correctness).** Typing "say pong" through the
   Android input path appeared in Pi as `Sayp ong`; clearing the app's mirror
   sent backspaces that could not delete the remote text (Pi's cursor was at
   column 0), and the next insertion was prepended (`say pong Sayp ong`). The
   `diffImeText` backspace/insert model assumes the app owns the buffer and the
   remote cursor trails the text — false for a cursor-addressed TUI. Addressed
   by append-only TUI input (`59105fb`).
2. **Trim-to-cursor is inert for Pi.** Pi hides the hardware cursor and paints
   its own block, so `LiveVtSurface` renders the full grid forever. The
   mutable-region boundary needs to come from the engine, not from a visible
   cursor. Addressed by the cursorless primary-screen reflow (`fe2b979`,
   `4aceb40`), with the old grid behind the `legacyCursorlessGrid` flag.
3. **Follow mode flaps.** "New output" appeared while the feed was effectively
   at the bottom; follow anchors on `[data-composer-cursor]`, which only exists
   for editing blocks. Addressed by the live-end sentinel anchor (`9792aba`).
4. **Completion snapshots duplicate the surface** and capture shell artifacts
   (zsh's `%` partial-line marker). The retention rule for a finished TUI
   session is undefined today. Token scoping stopped the per-message churn;
   the bounded record for a finished TUI remains open.
5. **41-column PTY truncates Pi's status line** (`… (auto)  deepse`). Pi clips
   to its own width; this is a sizing/product consideration, not a renderer
   bug.

## Presentation evaluation: block vs app surface

The current model came from shell commands: one block per command with
`editing → running → completed` phases. A long-running primary-screen TUI is
not a command; it is a session that continuously repaints. Three options:

**A. Keep Pi as a normal block in the feed (status quo).**
Pros: one conversation timeline; previous commands stay scrollable; smallest
change once OSC 133 is scoped. Cons: vertical space is consumed by card chrome
and the shared scroll container; Pi's viewport is smaller than the screen; the
feed scroll and the app's own scroll compete; completion snapshots duplicate
the surface; long sessions bloat history.

**B. Session surface with focused "app mode" (recommended).**
While the foreground process is a primary-screen application, present one live
HTML surface at the full available height (below the top bar, above the key
bar), with the conversation as the surrounding timeline rather than a card per
redraw. The TUI session stays one entry in the feed; leaving the app returns to
the same feed position, and the completed entry is a bounded summary (or a
deliberate final-screen record), never per-render snapshots.
Pros: full-height TUI; no card chrome; one surface per session; no duplication;
keeps HTML selection/copy and styles; consistent with "ShittyUI translates
terminal state" without pretending a TUI is a command. Cons: more UI work
(enter/exit transition, back affordance, gesture routing, unread indication);
requires a foreground-process signal from Rust.

**C. Treat every TUI like the alternate screen (Canvas fullscreen).**
Pros: trivial, battle-tested, zero churn. Cons: loses the differentiator for
the flagship Pi case (no DOM text selection, no HTML styling host), contradicts
the Pi MVP goal.

Recommendation: **B, phased, with A as the guaranteed fallback.** Non-goals for
the first phase: message-level navigation inside Pi, multi-session app tabs,
and bidirectional scrollback sharing between Pi and the feed.

## Fix plan and landing status

1. **Scope OSC 133 to the outer shell.** Extend the shipped integration to tag
   its markers with a per-session token (for example
   `OSC 133;A;shitty=<token>`), and only honor tagged markers in the observer.
   Pi emits untagged `133;A/B/C`, so it can never enter the semantic pipeline.
   Defense in depth: also gate on foreground process-group ownership of the PTY
   where libghostty exposes it. Remove the current repeated-`C` recovery
   behavior for untrusted sources. Landed in `e87e6af`
   (`fix(osc): scope shell lifecycle markers to the session token`).
2. **One surface per running TUI.** Do not snapshot a running primary-screen
   application into completed blocks. Define the retention rule for a finished
   session explicitly (bounded final lines, or a collapsed entry with exit
   status only). Partially addressed: token scoping removed repeated completion
   snapshots while the application runs, and the finished-TUI retention rule
   remains open.
3. **App-focus presentation.** Add an expanded layout for the active
   primary-screen surface; keep the session as a single feed entry. Landed as
   full-height live rendering (`dccaafa`, `ae93ae0`); the session stays one
   feed entry.
4. **TUI input mode.** While a primary-screen application is presented, make
   text input append-only: never emit mirror-diff backspaces; reset the mirror
   aggressively; keep special keys and paste as direct encodings. Landed in
   `59105fb` (append-only TUI text input).
5. **Follow mode.** Anchor "following" on the live surface container (or a
   bottom sentinel) rather than the composer cursor. Landed in `9792aba`
   (`fix(feed): anchor follow mode on the live-end sentinel`).

## Verification for the fix

Automated coverage exists for token gating, append-only input and the follow
sentinel. The device re-run remains part of the pending Motorola/Gboard
acceptance. Re-run the device journey and assert:

- one `pi` session produces exactly one feed entry (plus later shell commands);
- no `(command unavailable) | exit unknown` entries appear while Pi runs;
- the entry that completes Pi carries the captured command and the real exit
  status;
- typing into Pi through Gboard preserves order and does not prepend;
- "New output" only appears after the user deliberately scrolls away.

## Open questions

- Does libghostty expose the PTY foreground process group, or should the app
  track the launched child process?
- Should Pi's message zones be adopted later as in-surface message navigation
  (a genuinely useful signal), independent of shell lifecycle?
- What is the right bounded record for a finished TUI: final screen, last N
  logical lines, or no output at all?
