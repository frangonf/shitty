# Pi regular-mode MVP acceptance

**Status:** Implementation landed; physical acceptance pending
**Date:** 2026-09-18
**Updated:** 2026-09-20
**Evaluated versions:** shitty `b0d5a00`, Pi `0.85.1`

## Goal

The core MVP proof is a real mobile coding-agent journey:

> From integrated ShittyUI, run Pi in regular mode inside one live command
> block, complete a coding turn with Gboard, exit Pi and return to the exact
> outer feed position.

This is a generic terminal-translation milestone, not a native Pi integration.
Pi remains one running zsh command. OSC 133 identifies that command's outer
lifecycle; Ghostty interprets Pi's VT output; React renders the decoded state as
mobile HTML without understanding Pi messages, tool calls or editor semantics.

## Product boundary

ShittyUI is a presentation layer over trustworthy terminal state:

```text
SSH bytes
    → Rust and Ghostty interpret VT
    → OSC 133 anchors the outer zsh command lifecycle
    → ordinary linear output becomes reflowable HTML
    → the active cursor-addressed region remains a coordinate-preserving HTML surface
    → React sends input back through the existing Ghostty encoders
```

Pi does not need to emit a private protocol. Its editor, messages, tool output,
selectors and overlays may all remain ordinary VT content inside one running
block.

The renderer must not invent semantics or history:

- React never parses raw terminal bytes;
- Rust and Ghostty remain authoritative for cells, styles, cursor and modes;
- linear output may reflow;
- cursor-addressed live regions retain rows and columns until a PTY resize lets
  the remote application repaint;
- only real terminal scrollback and current state are retained;
- erased or overwritten frames do not become fabricated conversation history.

Pi-specific JSON, RPC or SDK integration could later add richer native objects,
but it is not required for the generic ShittyUI experience.

## Required launch mode

The primary MVP path runs Pi's regular TUI directly from the ShittyUI composer:

```bash
PI_IMAGE_PROTOCOL=none pi --tui-mode regular
```

Regular mode stays on the primary screen and redraws through ordinary VT cursor,
erase and style operations. That behavior is the test case for the live HTML VT
surface inside a running ShittyUI block.

Pi's fullscreen mode remains the correctness fallback:

```bash
PI_IMAGE_PROTOCOL=none pi --tui-mode fullscreen
```

Fullscreen mode enters the alternate screen. Alternate-screen applications
remain on the rigid Canvas for the MVP and never enter ShittyUI history.
Explicit Terminal selection remains available for regular mode if the HTML
surface fails.

Inline terminal images are outside the MVP renderer, so both commands force
`PI_IMAGE_PROTOCOL=none`.

## Why zmx appears in the development record

zmx was the local development instrument used to run Pi inside a controllable
PTY, send exact input bytes, retain sessions and inspect normalized and raw VT
history without attaching the investigating agent directly to the TUI. That
work established the behavior of Pi regular and fullscreen modes and is
recorded in [Probing TUI VT behavior with zmx](learnings/tui-vt-probing-with-zmx.md).
Device testing later found that Pi regular mode emits its own OSC 133 message
zones, which collide with the shell lifecycle markers; that investigation and
its presentation consequences are recorded in
[Pi OSC 133 zone collision and primary-screen TUI presentation](learnings/pi-osc133-zone-collision.md).

zmx is not a dependency of the Pi rendering MVP. Product work around persistent
SSH sessions, detach/reattach, reconnect UX and session management belongs to a
later transport milestone alongside mosh and related connection work. Saved
server profiles are now a separate narrow exception in the
[saved-server/key-management plan](server-key-management.md), not terminal
session persistence. The probe remains valuable documentation and may inform
that future phase.

## Evaluation evidence

### Regular mode

The zmx-assisted probe showed that Pi regular mode:

- did not emit `CSI ? 1049 h`;
- did not request mouse tracking;
- used synchronized updates, erase-line and relative cursor movement to redraw
  its editor and footer;
- accepted text correctly inside its own PTY;
- remained one dynamic primary-screen command from the shell's perspective.

This is not missing semantic information: it is decoded terminal state. The
MVP renderer must present that state faithfully inside the active block without
trying to classify Pi's internal content.

### Fullscreen mode

Pi fullscreen mode emitted alternate-screen, mouse, focus, synchronized-update,
bracketed-paste, modified-key and Kitty-keyboard requests. A focused Ghostty
probe confirmed that shitty recognized alternate screen and mouse tracking,
encoded `Shift+Enter` as `CSI 13;2 u` and kept plain Enter as carriage return.

Fullscreen mode therefore remains the rigid Canvas fallback and a useful
control case, not the desired regular-mode ShittyUI presentation.

## Required implementation behavior

### Live primary-screen VT block

While Pi regular mode is running:

- the ShittyUI feed remains presented;
- Pi occupies one stable running command block;
- the mutable cursor-addressed portion is rendered as grouped HTML terminal
  runs, not one DOM node per cell;
- normal terminal styles, wide characters, cursor position, erase operations
  and synchronized redraws remain faithful;
- input, paste and keys continue through Ghostty encoders;
- PTY resize is authoritative: the renderer changes geometry, the remote app
  receives the new size and Pi repaints;
- linear output and real scrollback remain navigable without preserving erased
  animation or editor frames.

The decoded live surface satisfies this path: Rust owns the terminal cells,
styles and cursor for the active region, and React renders grouped runs inside
the lifecycle block without flattening cursor-addressed redraws.

### Input routing

Input behavior depends on lifecycle state:

- keyboard Enter inserts the private zsh multiline newline only while an
  editing shell block is active;
- Enter during a running interactive block is ordinary terminal Enter;
- Pi multiline input requires accessible `Shift+Enter`;
- Escape, Tab, arrows, Backspace and `Ctrl+C` remain available.

### Alternate-screen fallback

If Pi runs with `--tui-mode fullscreen`, or another application enters the
alternate screen, shitty automatically presents the existing rigid Canvas.
Leaving alternate screen restores the same selected ShittyUI mode and feed
position.

## Delivery workstreams and order

The MVP was delivered as three workstreams. The first two have landed and the
third ends in physical acceptance.

### 1. OSC testing and observability foundation

Status: complete. The fixture, replay path, decoded snapshot contract and
timing hooks landed first:

- a sanitized, deterministic regular-mode Pi VT fixture;
- byte-backed replay through the real `GhosttyEngine` path;
- assertions for lifecycle, cells, styles, cursor, geometry and real
  scrollback;
- a versioned decoded snapshot fixture reusable by TypeScript renderer tests;
- safe frame/revision/run counters and decode/derive/commit timing hooks.

The fixture is the renderer specification. It must contain no credentials,
private paths, user command output or model conversation copied from a real
session. Use a synthetic home and harmless deterministic content.

### 2. Live VT renderer

Status: complete. Grouped HTML runs and the cursorless reflow are implemented
in `src/terminal/liveVtModel.ts`, `LiveVtSurface.tsx` and
`ReflowedVtSurface.tsx` with fixture-backed tests.

Grouped HTML runs were built incrementally with TDD against that fixture: one
failing assertion for each behavior (styles, wide cells, cursor, erase, resize,
synchronized redraw and skipped stale frames), then the smallest passing
renderer change. Performance changes use the foundation's measurements rather
than intuition.

### 3. Pi regular-mode MVP

Status: implemented; physical acceptance pending. Lifecycle-aware input
routing, `Shift+Enter` and documentation are in place. The remaining work is
the Motorola validation against the integrated renderer described in the
physical acceptance checklist.

Broader lifecycle diagnostics should be added only when the replay or renderer
exposes a concrete need. Neither React nor its renderer parses raw VT, and none
of the workstreams may log command text, output, cwd or raw terminal payloads.

## Known challenges

### Live-surface performance

Pi may redraw several rows frequently. The HTML renderer must group adjacent
cells into styled runs, consume latest-state-wins snapshots and measure decode,
derive and commit costs before optimization. It must not create one React
component per cell or retain every frame.

### Feed and surface scrolling

The outer feed owns historical command navigation. The live Pi surface also has
real terminal scrollback. The MVP must establish clear gesture ownership so a
vertical gesture does not both move the feed and mutate the remote application.
Pi regular mode does not request mouse tracking, which makes local mobile
scrolling safer than fullscreen mode.

### Essential mobile controls

The key bar exposes a Shift modifier, so `Shift+Enter` is available. Page
Up/Down remain unbound. Add them only if physical testing shows that touch
scrolling is insufficient.

### Accepted limitations

- Remote OSC clipboard writes remain denied.
- Kitty and other inline image rendering remains deferred.
- Hyperlink activation is not an MVP requirement.
- Alternate-screen applications remain Canvas-rendered.
- ShittyUI does not label Pi messages or tool calls semantically.
- Persistent zmx session UX remains part of the later transport milestone.

## Physical acceptance checklist

### Regular-mode ShittyUI path

- [ ] Launch regular-mode Pi from the ShittyUI composer.
- [ ] Confirm ShittyUI remains presented and Pi occupies one running block.
- [ ] Confirm no primary-screen Canvas is visible unless Terminal is explicitly
      selected.
- [ ] Tap Pi's editor and open Gboard reliably.
- [ ] Type, delete, move the cursor and submit a prompt.
- [ ] Insert a multiline prompt using `Shift+Enter`.
- [ ] Observe assistant streaming and a bounded tool-call result.
- [ ] Open and close a selector or overlay such as `/model` or `/tree`.
- [ ] Verify colors, wide characters, cursor placement, erase/redraw and
      synchronized updates remain correct.
- [ ] Navigate real output history without preserving erased editor or animation
      frames.
- [ ] Resize through Gboard show/hide and portrait/landscape and confirm Pi
      repaints at the new PTY geometry.
- [ ] Exit Pi and confirm the exact outer feed position returns.
- [ ] Confirm completing the block freezes bounded real output rather than a
      sequence of overwritten frames.

### Fallback

- [ ] Launch fullscreen Pi and confirm alternate screen automatically uses the
      rigid Canvas.
- [ ] Exit fullscreen Pi and confirm the current session's ShittyUI feed returns.
- [ ] Confirm explicit Terminal mode remains usable for regular Pi.

## Completion criteria

The MVP passes when:

1. Regular-mode Pi works as one live HTML VT block without Pi-specific parsing.
2. Ordinary linear output reflows, cursor-addressed live state preserves
   terminal geometry, and a cursor-hidden frame reflows one line per terminal
   row.
3. Only actual scrollback and current state are retained.
4. Gboard input, `Shift+Enter`, exit and resize work on the Motorola.
5. Exiting Pi restores the exact feed position in the same SSH session.
6. Fullscreen Pi and other alternate-screen applications retain rigid Canvas
   correctness.
7. React parses no VT bytes and Ghostty remains terminal authority.
8. zmx persistence and broader SSH session UX remain explicitly deferred.

## Related documentation

- [ShittyUI conversation workspace](shitty-ui-conversation.md)
- [ShittyUI product definition](shitty-ui.md)
- [Product roadmap](roadmap.md)
- [Terminal renderer invariants](invariants.md)
- [Probing TUI VT behavior with zmx](learnings/tui-vt-probing-with-zmx.md)
- [Pi OSC 133 zone collision and primary-screen TUI presentation](learnings/pi-osc133-zone-collision.md)
