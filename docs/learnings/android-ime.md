# Android IME layout learnings

Gboard exposed a layout bug that desktop and emulator testing did not: after
`clear` or enough output, the live grid could continue below the keyboard.
Some of that output did not become reachable through scrollback until another
key was typed. Moving the hidden textarea to the cursor made the prompt look
better in isolated cases, but did not correct the terminal or remote PTY size.

## Working model

[Chuchu](https://github.com/jossephus/chuchu) (MIT) provided the useful
behavioral reference:

- keep the Android activity at its normal size with
  `windowSoftInputMode="adjustNothing"`;
- apply the IME inset to the entire terminal column;
- derive terminal rows and columns from the resulting Canvas size;
- resize the emulator and remote PTY when that grid changes;
- keep the hidden editor at the bottom of the visible terminal layout rather
  than moving it with the terminal cursor.

The WebView equivalent uses `window.visualViewport` as the visible area above
Gboard. The React app shell is fixed to that viewport, so the terminal Canvas,
accessory bar and hidden textarea move and resize together. `ResizeObserver`
then computes the grid from the actual Canvas container.

Resize delivery is immediate but serialized. While one resize is in flight,
new dimensions replace the pending dimensions. This preserves the final size
from the IME animation without allowing concurrent IPC calls to apply stale
rows after newer ones.

## Rejected approach

Do not combine Android `adjustResize` with JavaScript cursor anchoring, Canvas
scroll offsets or repeated hidden-textarea repositioning. Those mechanisms
compete over which viewport is authoritative and can hide a stale PTY size
instead of fixing it. A terminal cursor is a cell in the emulator grid; it is
not a DOM element that should drive page scrolling.

A custom Android `InputConnection` is also unnecessary for this layout issue.
It remains an option only if physical testing finds composition, deletion or
surrounding-text behavior that the WebView textarea cannot represent.

## Touch scroll delivery

Touch and wheel deltas are accumulated and sent at most once per animation
frame, following Chuchu's frame-coalescing pattern. Partial rows remain in the
gesture accumulator, and bounded velocity gain lets a fast swipe cover more
history without making slow drags uncontrollable. Remote mouse tracking still
takes precedence over local scrollback.

## Physical acceptance

The fix was accepted on the supported Motorola/Gboard target with this flow:

1. Open Gboard and run `clear`.
2. Fill the visible terminal with repeated `ls` output.
3. Run `clear` again and continue producing output.
4. Confirm the prompt and new output remain above Gboard.
5. Scroll immediately, without typing another character first.
6. Compare precise slow drags with accelerated fast swipes.

The terminal remained correctly sized and scrollback stayed available during
this sequence. Keep this physical test when changing Android window behavior,
visual-viewport handling, terminal sizing or hidden-input placement.
