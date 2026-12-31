# ShittyUI conversation workspace specification

**Status:** Live VT block implemented; combined Motorola/Gboard acceptance pending
**Date:** 2026-09-16
**Updated:** 2026-12-12
**Scope:** Integrated zsh primary-screen sessions in [opt-in preview builds](review.md)

## Summary

ShittyUI presents an integrated primary-screen shell as a full-height,
conversation-style workspace. Commands are user messages, command output is a
streaming response, the in-feed live shell prompt mirrors the shell buffer and
grows for multiline editing, and the permanently docked single-line
`ComposerBar` above `KeyBar` provides tap-to-focus alongside **Run command**
(`↑`) and **Stop command** (`■`). The user does not see the terminal Canvas while ShittyUI is the
presented primary-screen mode.

Ghostty remains the terminal authority. Rust continues to receive every host
byte, interpret terminal state, encode input and derive shell lifecycle. React
renders bounded lifecycle and decoded VT projections supplied by Rust; it never
parses escape sequences and never becomes a second shell or TUI editor.

Completed linear output becomes reflowable HTML. The active shell prompt
requires explicit editing state. All other decoded screens use an HTML grid
in ShittyUI. Canvas remains available by selecting classic Terminal mode.

## Goal

Make ordinary remote shell work feel as direct and navigable on a phone as a
modern chat application without weakening terminal correctness.

A successful ShittyUI session has one chronological feed:

```text
┌ command ────────────────────────────┐
│ git status                          │
└─────────────────────────────────────┘

On branch main
nothing to commit, working tree clean
                                                exit 0

┌ command ────────────────────────────┐
│ cargo test                          │
└─────────────────────────────────────┘

running 42 tests
...
                                                running

┌ live shell ─────────────────────────┐
│ ~/project                           │
│ ❯                                   │
└─────────────────────────────────────┘
```

The feed must support streaming, inspection, selection, copy, navigation,
collapsing and command reuse. It must also host one live primary-screen VT
surface without requiring application-specific semantics, while preserving a
correct Terminal fallback and rigid alternate-screen behavior.

## Product decisions

1. **ShittyUI is a conversation, not a terminal with cards above it.** The
   integrated primary-screen feed owns the available content area. The previous
   45%-height completed-command panel plus visible Canvas was transitional and
   has been removed.
2. **The active command is a block.** A block exists while the user edits, keeps
   the same identity while it runs, and becomes immutable when it completes.
3. **The composer mirrors the remote shell.** React does not own an editable
   command buffer. Gboard and key input still travel through the hidden input,
   Rust and Ghostty to remote zsh. The composer displays the resulting semantic
   terminal state.
4. **Terminal state streams into the active block.** Linear output reflows as
   logical lines. Cursor-addressed mutable state preserves terminal geometry in
   a live HTML surface; responsiveness comes from PTY resize and remote repaint.
5. **Canvas is a compatibility surface.** Terminal mode, alternate screen and
   unintegrated shells remain complete Ghostty grids. A primary-screen TUI does
   not require Canvas merely because it redraws in place.
6. **No host output is silently lost.** Startup output and primary-screen
   output that occurs outside an executing command must become bounded shell
   output items or remain available through an explicit compatibility
   presentation while that support is being introduced.
7. **Terminal correctness wins.** If trustworthy lifecycle or decoded terminal
   state cannot be established, shitty presents Terminal rather than
   fabricating a conversation or terminal surface.

## Non-goals

This milestone does not:

- replace Ghostty with a browser terminal emulator;
- make React parse OSC, ANSI, VT or shell output;
- infer Pi messages, tool calls or other application-specific meaning from
  terminal cells;
- retain erased rows or intermediate redraw frames as fabricated history;
- make a browser `textarea` or `contenteditable` authoritative for terminal
  input;
- reflow cursor-addressed live regions or alternate-screen applications;
- support every shell or keyboard;
- create an independent terminal emulator or retained grid for every completed
  block, or import Warp's sum-tree layout and custom input editor;
- add persistence, session restoration, persistent zmx sessions, profiles,
  mosh, native agent semantics or new SSH features;
- optimize based on synthetic benchmarks before a measured bottleneck exists.

Saved server profiles and key management now have a separately approved
[implementation and connection-UX plan](server-key-management.md). They remain
outside this conversation-rendering milestone; saving a server does not persist
its terminal history or restore a session.

## Current state and gaps

The implementation now provides the required conversation foundation:

- `bootstrap/zsh.zsh` emits OSC 133, OSC 7 and bounded multiline metadata from
  the first prompt;
- `src-tauri/src/osc/observer.rs` observes markers without rewriting bytes;
- `src-tauri/src/engine/ghostty.rs` owns editing, completion, running and output
  extraction through Ghostty grid references;
- `src-tauri/src/blocks/mod.rs` stores bounded immutable completed commands and
  shell output;
- `src/shittyui/react/ShittyUi.tsx` renders the full semantic lifecycle as
  one DOM conversation. `src/terminal/ConversationFeed.tsx` supplies live VT
  content and Android back handling;
- `src/terminal/liveVtModel.ts` groups decoded cells into styled HTML runs and
  separates reflowable output above the cursor from the mutable terminal
  region;
- `src/terminal/LiveVtSurface.tsx` renders that region at measured PTY cell
  geometry inside the running block;
- `src/terminal/TerminalView.tsx` remains the complete rigid fallback.

The version-two semantic contract streams editing and running state, preserves
text around the authoritative cursor, keeps the primary-screen Canvas hidden
while integrated ShittyUI is presented and separates explicit Tab completion
from zsh history suggestions. The binary terminal snapshot now supplies the
live HTML region: grouped runs retain cells, styles, wide characters and
cursor geometry, each new frame replaces overwritten state rather than creating
history, and a cursor-hidden frame reflows one line per terminal row. The
remaining MVP gap is combined regular-Pi input and Motorola/Gboard acceptance.

## Behavioral model

### Feed items

The Rust-owned semantic feed contains two item kinds.

#### Command block

A command block represents one zsh command and has these phases:

- `editing` — the prompt is ready and the remote line editor owns input;
- `running` — preexec has occurred and primary-screen output may stream;
- `completed` — completion has frozen command, output and status.

A command block includes:

- stable session-local ID;
- phase;
- command text;
- logical output lines and, while active, an optional live VT surface;
- working directory captured for the command;
- exit status when known;
- truncation state when bounded limits were reached.

Exactly one command block may be mutable. A completed block never changes. The
live surface is not a second block type or application adapter; it is decoded
terminal state rendered inside the running lifecycle container.

#### Shell output block

A shell output block represents primary-screen output that cannot honestly be
attributed to one executing command, including startup/MOTD output and
background output received while zsh is at a prompt. It has no fabricated
command or exit status.

This is the small concept we take from Warp's early/background output handling;
we do not take its full background block implementation.

### Live primary-screen VT surface

Rust exposes the decoded cells, styles, cursor and geometry. React groups
adjacent cells into HTML runs and preserves the entire screen, including
blank rows and cells above the cursor. Moving or hiding the cursor does
not make earlier rows safe to reflow. The `legacyLiveLayout` renderer flag
restores the earlier cursor-based presentation for comparison.

This is terminal presentation, not semantic inference. OSC 133 still identifies
only the outer shell command. The renderer does not need to know whether the
application is Pi, a progress display or another primary-screen TUI.

History follows terminal truth: retain actual Ghostty scrollback and current
state, but never archive overwritten menus, spinners, editor rows or animation
frames. On resize, change the PTY geometry and let the remote application
repaint rather than browser-reflowing cursor-addressed rows.

### Stable identity

An ID is reserved when an active command block is created, not when it
completes. The same ID is used while editing, running and completed. Completion
updates one feed item atomically and appends the next editing block.

Stable identity is required to preserve DOM keys, focus, text selection and
scroll anchors while output arrives.

### Lifecycle

The normal integrated lifecycle is:

```text
first prompt/input marker
    → create editing block

input redraw
    → update editing command mirror

OSC 133 C / preexec
    → retain ID
    → freeze canonical submitted command
    → capture working directory
    → change phase to running

primary-screen output
    → update bounded logical output
    → update the live VT surface when the application mutates terminal rows

OSC 133 D;status
    → freeze output
    → attach status
    → change phase to completed

next prompt/input marker
    → create next editing block
```

Alternate-screen entry changes only the presented mode. It does not create
ShittyUI output. Alternate-screen exit restores the feed and its previous
scroll position. The command that launched the TUI completes only when its
normal completion marker arrives.

### Recovery

OSC and shell hooks are evidence, not an infallible transaction log. The model
must remain conservative under:

- repeated A, B, C or D markers;
- missing markers;
- C received while another command appears to be running;
- D received without a running command;
- shell startup or channel termination during any phase;
- prompt markers emitted by a nested or misconfigured program;
- resize and primary-screen reflow during execution.

Repeated markers must not duplicate completed blocks. A repeated C may freeze
the previous running block with unknown status before starting recovery. A D
without a running block is ignored. Disconnect may freeze a running block with
unknown status if its output can be captured safely.

The implementation should keep transition policy as pure and testable as
practical, following Warp's lifecycle-coordinator lesson without copying its
large state model.

## OSC 133 and shell integration contract

The MVP zsh integration uses these sequences and appends a per-session
`;shitty=<token>` field to every OSC 133 marker:

| Sequence              | Meaning in ShittyUI                                  |
| --------------------- | ---------------------------------------------------- |
| `OSC 133;A`           | Initial prompt begins                                |
| `OSC 133;B`           | Editable command input begins                        |
| `OSC 133;P;k=c`       | Continuation prompt; input remains in the same block |
| `OSC 133;S;lines=<n>` | Bounded multiline input line count                   |
| `OSC 133;C`           | Submitted command begins execution                   |
| `OSC 133;D;<status>`  | Executing command finishes                           |
| `OSC 7`               | Working-directory evidence                           |

Rules:

1. The observer is bounded and chunk-safe.
2. Every original byte is written to Ghostty exactly once.
3. Semantic transitions are applied after Ghostty consumes each marker's
   terminating byte.
4. React never sees or parses the sequences.
5. Unknown fields and malformed sequences do not mutate lifecycle state.
6. Alternate-screen cells never enter the feed.
7. OSC 7 is bounded, decoded defensively and attached at command start.
8. Only OSC 133 markers carrying the session token are honored. Untagged zones
   written by applications such as regular-mode Pi cannot mutate shell
   lifecycle state.

### Canonical command text

The submitted command must include the complete zsh buffer even when the cursor
is not at its end. The implementation will first make Ghostty extraction scan
the complete current semantic input region rather than stopping at the cursor.
If terminal semantics cannot make that reliable, the zsh preexec hook may add a
small, bounded and safely encoded command field to the C event. Such an
extension must remain byte-transparent, must not log command text, and must be
ignored outside the expected lifecycle phase.

A large general-purpose shell protocol is explicitly out of scope.

## Rust contract

The exact Rust names may evolve, but the frontend-facing version-two shape is:

```text
ShittyUiSnapshot {
    version,
    revision,
    integration,
    items,
}

integration = pending | active | unavailable

item = Command {
    id,
    phase,
    command,
    cursor_offset,
    output,
    working_directory,
    exit_status,
    command_truncated,
    output_truncated,
}
     | ShellOutput {
    id,
    output,
    output_truncated,
}

phase = editing | running | completed
```

The semantic snapshot is separate from binary terminal snapshot v1. The live
surface combines the sole active running block with decoded terminal state; it
does not copy mutable grid frames into completed semantic history. The exact
projection may reuse the binary snapshot or add a versioned bounded surface
contract. Any breaking Rust/TypeScript codec change bumps its version in the
same commit. React never receives raw VT bytes.

### Ownership

- `GhosttyEngine` owns mutable lifecycle capture and live terminal state because
  only its actor thread may access Ghostty handles.
- The block store owns bounded completed items and stable ID allocation.
- The actor exposes a request for the latest semantic snapshot.
- The SSH/session manager forwards only typed requests and revision events.
- React owns presentation-only state: focus, collapsed blocks, text selection,
  copy feedback and feed scroll mode.

### Updates and backpressure

Lifecycle and live-surface updates use the existing latest-state-wins pattern:

1. Host data mutates Ghostty and lifecycle capture on the actor thread.
2. The actor publishes payload-free revision events at most once until the
   frontend pulls the latest state.
3. React pulls at most once per animation frame and may skip stale revisions.
4. Commands, output, live cells, item count, total bytes and event queues remain
   bounded.

The client requests immutable history after its last retained ID. An evicted
cursor requires a full update. Active output and the live surface are still
derived on pull. The separate [roadmap](roadmap.md) covers named workspaces
and Pi RPC outside this renderer.

## Presentation contract

### Primary integrated ShittyUI

The content area is one vertically scrollable DOM feed. It renders shell output
items, completed commands, the running command and the editing composer in
chronological order. The old 45% height limit is removed.

The [presentation rule](shitty-ui-protocol.md#choose-the-live-view) keeps
the whole current primary screen in the running command's card. Completed
results use logical lines. Overwritten frames never become feed items.

The canvas is invisible and inactive while the conversation is presented.
It remains mounted or has an equivalent measurement surface so the remote PTY
retains valid rows, columns and pixel dimensions.

### Terminal and compatibility presentation

Terminal mode displays the complete canvas grid. In ShittyUI, alternate
screens, mouse reporting and sessions without a live protocol item display
a full HTML grid. The transparent canvas underneath continues to route
pointer events for that grid. Temporary presentation changes preserve the
selected mode and the mounted conversation.

### Pending integration

Before the first valid integrated prompt, ShittyUI may show a bounded startup
or connecting item. Startup bytes must remain in Ghostty and be recoverable in
Terminal. Once integration is confirmed, primary startup output should be
represented as a shell output item where safely derivable.

If the zsh probe reports unavailable, preserve the untouched login shell and
show its full screen in the selected renderer.

## Composer and input

The composer is a read-only semantic mirror of the remote zsh line editor:

- tapping it focuses the existing hidden terminal input;
- committed text, keys and paste still go through Rust and Ghostty encoders;
- zsh remains authoritative for history expansion, completion, cursor movement
  and editing;
- React does not predict edits or modify the remote buffer;
- Enter is never synthesized by a reuse action;
- command reuse inserts single-line text through mode-aware paste and leaves
  execution to the user; multiline or truncated commands can be copied, but do
  not offer **Edit**. Rust rejects multiline reuse before changing the draft
  because the remote paste mode can change before input arrives;
- terminal key-bar taps preserve hidden-input focus so Gboard stays open while
  the shell still expects input;
- resizing the workspace above the keyboard keeps the live cursor visible
  while following;
- tapping dimmed suggestion text focuses the composer without accepting or
  executing it;
- the terminal key bar's Right Arrow preserves zsh's native suggestion
  acceptance behavior;
- keyboard Enter inserts a literal newline through a private zsh ZLE widget;
- the docked `ComposerBar` **Run command** (`↑`) button always submits zsh's current buffer with shell
  Enter (never accepting dimmed text implicitly), switching to **Stop command** (`■`) while running.

Those composer rules apply only while the active block is editing. During a
running interactive block, text and keys target the remote application. Plain
Enter stays plain Enter, modified keys use Ghostty's negotiated encoding and
the live surface exposes the application cursor without becoming an editable
React model.

Rust exposes the editing cursor as a Unicode code-point offset relative to the
complete mirrored command. The composer renders a caret at that offset and dims
the mirrored suffix after it, so zsh history/autosuggestion text is visually
distinct while input remains shell-owned. Text after a manually moved cursor is
also dimmed because OSC 133 does not distinguish a suggestion from ordinary
buffer text after the cursor.

Tab-completion listings are not part of the zsh editing buffer even though
Ghostty tags their cells as semantic input. Rust uses the initial and
continuation OSC 133 B boundaries plus soft-wrap topology to keep marked buffer
rows in the composer. Because multiline zsh history suggestions have the same
terminal semantics as completion rows, unmarked rows become ephemeral,
tappable completion output only after an explicit local Tab request and when
no text remains after the caret. A visible suffix keeps all continuation rows
in suggestion-only presentation even if Tab is pressed. Ordinary text, key or
paste input clears completion intent, leaving history matches solely in the
dimmed composer suggestion. The feed renders up to 100 completion rows,
pins the cursor line to the top while they are present and marks longer lists
as truncated. Dismissing the list preserves the already-visible caret position
instead of immediately re-anchoring the short composer to the viewport bottom.
Column entries are individual touch targets. Tapping one uses zsh's native
word deletion plus a safely escaped paste to replace the incomplete word (or
append after whitespace); it never sends Enter.

The multiline composer remains shell-owned. The integration binds Alt+Enter to
a ZLE widget that appends `\n` to `LBUFFER` and emits only a bounded semantic
line count, never command text. This lets Rust separate literal buffer lines
from completion rows. The in-feed live prompt card grows with those lines while
keeping scroll margin above the docked `ComposerBar` and terminal key bar.

## Feed scrolling and navigation

Feed scroll state is explicit:

```text
following
inspecting
```

While `following`, editing and running updates keep the live block visible.
Manual upward scroll, selecting text or focusing an older block enters
`inspecting`. New output must not move the viewport while inspecting.

Normal touch scrolling is the only historical navigation. While inspecting,
the UI shows one contextual `Jump to latest` pill, renamed `New output` when
the feed changes. It is hidden while following; no floating previous/next
command arrows overlay the conversation.

Jump to latest resumes following and reveals the active block without focusing
terminal input or opening Gboard. Tapping the composer remains the explicit
keyboard action. Sending key, text or paste input also returns to the live
block. Feed position survives temporary alternate-screen presentation.

## Selection, copy and reuse

Completed command and output text uses native DOM selection. Touch gestures in
the feed must not be claimed by terminal scrolling or summon Gboard unless the
composer is intentionally activated.

Keep the command, outcome and reuse button together. The leading chevron
collapses or expands output. Results longer than 14 lines initially show
the first two and last four lines. Search still covers all retained lines
and expands the matching result. The **…** button opens actions for just
one result at a time. From there, pin it, copy the command, output or
complete result, or filter lines and copy only matches. The copy actions
for the full result keep their original meaning even while filtered.

History remembers the last query while this reader stays mounted. Expand the
matching line count to browse twelve hits at a time. Opening a line marks its
logical location, even when output wraps or was initially folded. The pinned
shortcut opens a clean search of retained pins. Eviction removes the pin.
While a classic or alternate screen is visible, the feed yields Back, selection
and scrolling to that screen. Returning restores the open history or reading
anchor and indicates new output received during inspection.

Turn off **Wrap lines** for wide tables to scroll one result horizontally.
The line picker copies a single line or an inclusive range from the original
output, counting from one. It preserves blank lines between selected rows
without appending a newline. Filtering, wrapping and paging never change
logical line numbers.

Preview builds also offer [local result views](shittyui-result-views.md).
Enable them in **Reader experiments**, then choose a view for a completed
result. The original lines remain available for selection, copy and search.

### Paged reading experiment

Turn on **Paged reading** under **Reader experiments** in a preview build.
The disconnected preview adds an 80-line sample. In that sample or a live
session, open **Result actions** → **Read pages** on a completed command.
Previous and Next turn one high-contrast page without animated scrolling.
The A controls change just this reader's text size. On a keyboard use left
and right, Page Up and Page Down, Home and End. Close, Escape or Android
Back returns to the same result. The overlay closes if retention evicts it.

The browser flows original logical lines through equal-width columns.
Rotation and font changes use the first visible line and an approximate
fraction through a line that spans multiple pages. Filtering in the feed
does not change these pages. An alternate screen still owns its rigid grid.
This option starts off and applies until the WebView reloads.

On a BOOX debug build with **regional refresh** enabled separately,
the app reports the visible reader rectangle on a turn or layout change.
It skips covered feed updates and reports the restored view once on close.
The reader requests no native refresh by itself. Browser layout and callback
tests cannot establish panel latency, flash frequency or ghosting.

[Huevish's postmortem](https://github.com/frangonf/huevish/blob/464284b3ad8845f14e47444d8bda2ca853650075/docs/postmortem.md)
records how inline widgets disrupted cell placement, selection and wrapping.
Keep these controls outside the live grid. Warp's
[contextual actions](https://github.com/warpdotdev/warp/blob/36f2de5563d7282759328cc5babd5f8e97c26e73/app/src/terminal/block_list_element.rs)
and [output filter](https://github.com/warpdotdev/warp/blob/36f2de5563d7282759328cc5babd5f8e97c26e73/app/src/terminal/block_filter.rs)
informed the interaction. The ShittyUI controls remain reachable by touch
and keyboard without hover.

Copy formatting is deterministic and tested for Unicode, multiline commands,
blank lines and truncation markers. Editing a previous command (`clearDraft`)
sends `Ctrl-U` to kill any existing prompt buffer into zsh's kill ring (so
`Ctrl-Y` can restore it) before pasting the reused single-line command without
Enter.

## Bounds and security

- Keep the existing limits on command bytes, output bytes, output lines, total
  history and block count.
- Apply equivalent limits to mutable active output and shell output items.
- Never persist or log command text as part of lifecycle diagnostics.
- Render command, output, cwd and status as text, never injected HTML.
- Remote OSC clipboard writes remain denied; user-initiated local copy is a
  separate trusted action.
- Malformed OSC payloads, invalid UTF-8 and oversized fields fail closed without
  stopping terminal delivery.
- Credentials remain outside snapshots and block state.

## Implementation plan

All behavior changes follow strict TDD: add one failing test, verify its reason,
then implement the smallest passing change.

### Phase 0: acceptance baseline

- Physically validate the merged zsh startup path on the Motorola.
- Record representative first prompt, multiline command, failure status, clear,
  long output and alternate-screen journeys.

### Phase 1: active semantic model

- Reserve stable IDs before completion.
- Expose editing, running and completed phases.
- Extract complete input independently of cursor position.
- Derive bounded streaming primary-screen output.
- Preserve completed immutability and existing eviction limits.
- Add shell output items for startup and unattributed primary output.

Primary tests cover first prompt, live editing, multiline editing, cursor-left
submission, Unicode, resize/reflow, repeated markers, missing markers,
background output, clear and alternate-screen exclusion.

### Phase 2: actor and IPC contract

- Add the versioned semantic snapshot request.
- Add payload-free coalesced revision notification.
- Thread the request through actor, manager and Tauri command boundaries.
- Prove queue bounds, latest-state coalescing and disconnect behavior.

### Phase 3: full-height conversation feed

- Replace the split completed-list/Canvas layout in ShittyUI.
- Render all semantic item phases in one feed.
- Keep terminal measurement active while Canvas is not presented.
- Preserve explicit Terminal selection and automatic alternate-screen switching.
- Preserve feed position across presentation transitions.

### Phase 4: feed interaction

- Implement following versus inspecting state.
- Stop new output from stealing historical position.
- Use native touch scrolling plus a contextual jump-to-latest/new-output
  affordance without floating previous/next controls.
- Add selection, copy and collapse actions.
- Add non-executing command reuse after copy/navigation is accepted.

### Phase 5: live primary-screen VT block

- First land a sanitized regular-mode Pi VT replay through `GhosttyEngine`, a
  shared decoded snapshot fixture and privacy-safe renderer timing counters.
- Build each renderer behavior with a failing fixture-backed test before the
  production change.
- Keep OSC 133 as the outer shell lifecycle boundary.
- Project Rust-owned terminal cells, style runs, cursor and geometry into the
  sole active running block without exposing raw VT to React.
- Reflow completed output while preserving coordinates for the live grid.
- Retain only real scrollback and current state, never overwritten frames.
- Route plain Enter and negotiated modified keys to the running application.
- Prove regular-mode Pi works without application-specific parsing as specified
  in [Pi regular-mode MVP acceptance](pi-mvp-acceptance.md).
- Keep fullscreen Pi and all alternate-screen applications on a rigid grid.

### Phase 6: physical acceptance

On the Motorola with Gboard, verify:

- first integrated zsh prompt appears as a composer without visible Canvas;
- typing, deletion, cursor movement, multiline input and explicit Tab
  completion mirror the remote shell;
- keyboard Enter inserts composer newlines while Send executes exactly zsh's
  current buffer and never accepts dimmed suggestions implicitly;
- Right Arrow preserves native zsh autosuggestion acceptance;
- ordinary output streams into the running response;
- regular-mode Pi runs as one live HTML VT block, accepts Gboard input and
  repaints correctly after resize;
- history inspection is not disturbed by new output or mutable redraws;
- selection and copy work without opening Gboard accidentally;
- jump to latest restores the composer without opening Gboard;
- exiting regular-mode Pi restores the exact feed position in the same SSH
  session;
- fullscreen Pi, Neovim and similar alternate-screen programs temporarily show
  the full grid and restore the current session's feed position afterward;
- Terminal mode remains a complete fallback;
- missing zsh starts the untouched login shell with the full grid.

## Completion criteria

The milestone is complete when:

1. No primary-screen Canvas is visible while integrated ShittyUI is presented.
2. Editing, running and completed commands appear in one chronological feed.
3. A block keeps stable identity through its complete lifecycle.
4. Running output streams without waiting for completion.
5. A primary-screen interactive command can expose one live HTML VT surface
   while retaining its block identity.
6. Linear output reflows; cursor-addressed rows preserve geometry; overwritten
   frames do not become history.
7. Completed blocks are immutable and bounded.
8. Startup/background primary output is not silently discarded.
9. Historical inspection is stable while new output arrives.
10. Alternate-screen and compatibility sessions retain the rigid terminal.
11. React parses no terminal protocol and owns no shell or TUI editing truth.
12. Automated quality gates and physical Motorola/Gboard acceptance pass.

## Warp review: lessons and boundaries

Warp is an AGPL-3.0-compatible behavioral reference. The review was pinned to
commit [`0ea952d3160c6aab785dd2b26eea41f5533cd20b`](https://github.com/warpdotdev/warp/tree/0ea952d3160c6aab785dd2b26eea41f5533cd20b).

Useful lessons:

- create and mutate an active block before completion;
- separate prompt, submitted command, execution and completion phases;
- make lifecycle transition policy tolerant and independently testable;
- finalize one block and create the next atomically;
- distinguish follow-latest from fixed historical viewport state;
- treat alternate screen as a separate terminal presentation;
- account for startup, early and background output.

Deliberately excluded Warp systems:

- per-block mutable terminal grids;
- sum-tree layout and desktop virtualization;
- Warp-owned shell input editor;
- custom general-purpose DCS JSON protocol;
- in-band command machinery, session restoration and shared sessions;
- AI rich-content, workflow and cloud metadata layers.

No Warp code is copied by this specification.

## References

### Project

- [ShittyUI product definition](shitty-ui.md)
- [Product roadmap](roadmap.md)
- [Architecture decision](ADR-0001-architecture.md)
- [Terminal renderer invariants](invariants.md)
- [`bootstrap/zsh.zsh`](../bootstrap/zsh.zsh)
- [`src-tauri/src/osc/observer.rs`](../src-tauri/src/osc/observer.rs)
- [`src-tauri/src/engine/ghostty.rs`](../src-tauri/src/engine/ghostty.rs)
- [`src-tauri/src/engine/actor.rs`](../src-tauri/src/engine/actor.rs)
- [`src-tauri/src/blocks/mod.rs`](../src-tauri/src/blocks/mod.rs)
- [`src/shittyui/react/ShittyUi.tsx`](../src/shittyui/react/ShittyUi.tsx)
- [`src/terminal/ConversationFeed.tsx`](../src/terminal/ConversationFeed.tsx)
- [`src/shittyui/core/semanticSnapshot.ts`](../src/shittyui/core/semanticSnapshot.ts)
- [`src/terminal/TerminalView.tsx`](../src/terminal/TerminalView.tsx)

### Warp behavioral reference

- [zsh precmd, preexec and prompt integration](https://github.com/warpdotdev/warp/blob/0ea952d3160c6aab785dd2b26eea41f5533cd20b/app/assets/bundled/bootstrap/zsh_body.sh)
- [pure lifecycle transition policy](https://github.com/warpdotdev/warp/blob/0ea952d3160c6aab785dd2b26eea41f5533cd20b/app/src/terminal/model/lifecycle/transition.rs)
- [lifecycle coordinator](https://github.com/warpdotdev/warp/blob/0ea952d3160c6aab785dd2b26eea41f5533cd20b/app/src/terminal/model/lifecycle/mod.rs)
- [block model](https://github.com/warpdotdev/warp/blob/0ea952d3160c6aab785dd2b26eea41f5533cd20b/app/src/terminal/model/block.rs)
- [block-list completion and active-block advancement](https://github.com/warpdotdev/warp/blob/0ea952d3160c6aab785dd2b26eea41f5533cd20b/app/src/terminal/model/blocks.rs)
- [block-list viewport and follow/fixed scroll states](https://github.com/warpdotdev/warp/blob/0ea952d3160c6aab785dd2b26eea41f5533cd20b/app/src/terminal/block_list_viewport.rs)
- [per-block grid model, reviewed but not adopted](https://github.com/warpdotdev/warp/blob/0ea952d3160c6aab785dd2b26eea41f5533cd20b/crates/warp_terminal/src/model/blockgrid.rs)

### Protocol

- [Semantic Prompts proposal for OSC 133](https://gitlab.freedesktop.org/Per_Bothner/specifications/blob/master/proposals/semantic-prompts.md)
- [Windows Terminal shell integration overview](https://learn.microsoft.com/windows/terminal/tutorials/shell-integration)
