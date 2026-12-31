# Android IME layout learnings

Gboard exposed a layout bug that desktop and emulator testing did not: after
`clear` or enough output, the live grid could continue below the keyboard.
Some of that output did not become reachable through scrollback until another
key was typed. Moving the hidden textarea to the cursor made the prompt look
better in isolated cases, but did not correct the terminal or remote PTY size.

## Keyboard and bar controls

- Android uses the selected system keyboard. Tap a connection field, the
  Terminal grid or the ShittyUI composer to focus text input. Android Back
  dismisses the keyboard. Language, theme and suggestion preferences live
  in Gboard's own settings. [Set up Gboard](https://support.google.com/gboard/answer/6380730)
  [Android keyboard visibility](https://developer.android.com/develop/ui/views/touch-and-input/keyboard-input/visibility)
- **Settings → Key row** offers **Always**, **With on-screen keyboard** and
  **Never**. **Always** is the default. Most keys preserve editor focus and
  send terminal input directly. Arming Ctrl, Alt or Shift requests editor focus
  so the next typed character can use that modifier. Physical keyboard input
  works in every mode.
- **Settings → Extra keys** adds navigation keys, shortcuts, symbols and
  function keys after Tab. Use the up and down arrows to change their order.
  Swipe the row sideways to reach keys off screen. The order is saved on this
  device across sessions. **Remove** deletes one extra key and **Reset extra
  keys** restores the standard row. A shortcut such as Ctrl+R sends its
  displayed combination. Other extra keys accept the armed modifiers.
- **Settings → Top bar** controls the app header separately for each
  orientation. The connected view defaults to shown in portrait and hidden
  in landscape. Open Settings from the connection screen, the key row, or
  the gear that appears when the key row is hidden. When both bars are hidden,
  the gear stays in the top-right corner. Android's system status bar follows
  the native activity policy.
- **Settings → Default view** chooses whether new sessions open in
  **Terminal** or **ShittyUI**, and **Settings → Appearance** offers System,
  Dark and Light; BOOX hardware adds **E-ink**, a light high-contrast display
  with steady controls.

## Terminal font size

Use **Settings → Terminal font** to adjust the grid from 8 to 32 pixels.
**Reset** restores 16 pixels. The preference is shared across sessions on
this device. On the classic grid, pinch with two fingers before starting a
scroll. The preview shows the new size and releasing a finger applies the
resize. Programs with mouse tracking keep their normal touch controls, so
use Settings to change the size there.

## Tauri and input

Tauri uses the device's Android WebView. The terminal focuses a hidden
textarea at the bottom of the workspace. Its HTML attributes request
lowercase typing, disable autocorrection, autocomplete and spellcheck, and
label the Enter key. WebView delivers keyboard and composition events.
React sends keys, committed text and paste through Tauri, and Rust applies
the session's terminal input rules. [Tauri WebView versions](https://tauri.app/reference/webview-versions/)
[HTML input hints](https://html.spec.whatwg.org/multipage/interaction.html)

The Android project setup script supplies the generated manifest and Kotlin
activity. The mise Android tasks apply that configuration at init and build
time. [Android project setup script](../../scripts/android-manifest.ts)

## Working model

[Chuchu](https://github.com/jossephus/chuchu) (MIT) provided the behavioral
reference for resizing the entire terminal column above the IME. On Android,
the activity requests `adjustResize` for compatible inset delivery and applies
the keyboard's bottom inset to the native content view. On Android 11 and
later, the activity follows the inset animation. The native window paints
behind the system bars, and the WebView stays inside the status bar and camera
cutout insets even when the status bar is temporarily hidden. This keeps
Android's bar surfaces clear of the app's header.
[Android keyboard insets](https://developer.android.com/develop/ui/views/layout/sw-keyboard)

The Moto G85 on Android 15 drew a white strip over the cutout whenever Gboard
opened with the status bar hidden. The WebView screenshot still showed an intact
header while the device screenshot showed the strip. Keeping the status bar
visible on Android 15 prevented the strip on that device.

The app fills the WebView, with its header anchored at the top. The connection
form scrolls within the available space. In a terminal session, the Canvas,
accessory bar and hidden textarea resize together. `ResizeObserver` computes
the grid from the Canvas container. The browser demo uses
`window.visualViewport` to fit the visible area.

The activity clears the IME inset it already applied before passing insets
to the WebView. The inset describes how much space the keyboard occupies
at the bottom. The activity reports actual IME visibility separately for
the key row preference. A floating keyboard can be visible with a zero inset.
[WebView inset handling](https://developer.android.com/develop/ui/views/layout/webapps/understand-window-insets)
[Android IME inset reference](https://developer.android.com/reference/android/view/WindowInsets.Type)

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

## Copy from the classic terminal

Scroll to the text you want, then choose **Select** in the key row or
**Settings → Select terminal text**. This freezes just the visible grid.
Drag over text in either direction or tap the first and last characters.
**Select all** covers the visible screen. **Copy** writes the selection to
the system clipboard. **Cancel** or Android Back returns without copying.

The session continues to receive output. Selection gestures stay local,
including in programs that track the mouse. Copy joins soft-wrapped lines,
keeps hard line breaks and omits concealed text. No terminal history is
saved. In selection mode Ctrl+A selects the grid, Ctrl+C copies and Escape
returns to the live terminal.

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
transition. On Android 15, check that the status bar stays visible and matches the app theme.
On versions with a hidden status bar, briefly reveal it with a top swipe
while Gboard is open. On a short viewport, confirm the connection form scrolls
without moving the header.
