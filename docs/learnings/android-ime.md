# Android IME layout learnings

Gboard exposed a layout bug that desktop and emulator testing did not: after
`clear` or enough output, the live grid could continue below the keyboard.
Some of that output did not become reachable through scrollback until another
key was typed. Moving the hidden textarea to the cursor made the prompt look
better in isolated cases, but did not correct the terminal or remote PTY size.

## Working model

[Chuchu](https://github.com/jossephus/chuchu) (MIT) provided the behavioral
reference for resizing the entire terminal column above the IME. On Android,
the activity requests `adjustResize` for compatible inset delivery and applies
the keyboard's bottom inset to the native content view. On Android 11 and
later, the activity follows the inset animation. The native window paints
behind the system bars, and the WebView stays inside the status bar and camera
cutout insets even when the status bar is temporarily hidden. This keeps
Android's bar surfaces clear of the app's header.

The Moto G85 on Android 15 drew a white strip over the cutout whenever Gboard
opened with the status bar hidden. The WebView screenshot still showed an intact
header while the device screenshot showed the strip. Keeping the status bar
visible on Android 15 prevented the strip on that device.

The app fills the WebView, with its header anchored at the top. The connection
form scrolls within the available space. In a terminal session, the Canvas,
accessory bar and hidden textarea resize together. `ResizeObserver` computes
the grid from the Canvas container. The browser demo uses
`window.visualViewport` to fit the visible area.

Resize delivery is immediate but serialized. While one resize is in flight,
new dimensions replace the pending dimensions. This preserves the final size
from the IME animation without allowing concurrent IPC calls to apply stale
rows after newer ones.

## Rejected approach

The initial Android implementation resized the app shell in React after a
visual viewport event. During keyboard opening, the WebView could change
its viewport before the app updated the shell. Native inset handling keeps
one source for the Android layout size. Keep the hidden textarea at the
bottom of that layout so keyboard focus remains in the visible workspace.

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

Watch the header while opening and closing Gboard from Host, Password and the
terminal. It should stay below Android's status bar area throughout the
transition. On Android 15, check that the status bar stays dark and visible.
On versions with a hidden status bar, briefly reveal it with a top swipe
while Gboard is open. On a short viewport, confirm the connection form scrolls
without moving the header.
