# shitty

A mobile-first SSH terminal with a Rust core and web UI.

**Status:** M1 established the Ghostty terminal and secure SSH foundation. The
M2 vertical slice now provides physically accepted mobile interaction,
zsh-first shell semantics and a full-height **ShittyUI** conversation workspace.
The remaining core MVP work is a live primary-screen HTML VT surface, proven by
a real [regular-mode Pi coding journey](docs/pi-mvp-acceptance.md), followed by
combined Motorola/Gboard acceptance. See
[docs/shitty-ui-conversation.md](docs/shitty-ui-conversation.md),
[docs/shitty-ui.md](docs/shitty-ui.md), [docs/roadmap.md](docs/roadmap.md) and
[docs/ADR-0001-architecture.md](docs/ADR-0001-architecture.md).

## Stack

- Tauri v2 for desktop and Android, with one Rust crate in `src-tauri`
- pinned `libghostty-vt` on a dedicated thread per terminal session
- pinned `russh` transport with TOFU known-host verification
- versioned binary snapshots mirrored by Rust and TypeScript codecs
- React 19 + Vite + Tailwind, with ShittyUI DOM for reflowable output and live
  primary-screen VT surfaces, plus Canvas2D for Terminal, alternate-screen and
  compatibility presentation
- bundled CaskaydiaMono Nerd Font Mono faces for single-cell Neovim and shell icons
- semantic keyboard, paste and hidden-textarea IME input encoded by Ghostty
- mise + pnpm + hk + Dagger CI + Maestro on a pinned Pixel 9 AVD

The secure SSH path is frozen except for correctness and security fixes while
we prove the mobile block experience. Further SSH product work resumes in the
later transport phase alongside mosh. Native agent integrations, Kitty images
and multi-session UI also remain post-MVP.

## Quick start

```bash
mise install
mise run setup:linux   # Linux only; desktop build + emulator packages
mise run install
mise run hooks:install
mise run dev           # desktop shell
```

The app icon source is `shitty_logo.png`. After changing it, run
`pnpm tauri icon icon-manifest.json` and commit the regenerated
`src-tauri/icons/` assets. Android init/build copies those icons into the
generated native project and configures its launch splash.

Android (device or emulator):

```bash
mise run android:init
mise run android:avd:init
mise run test:android:avd   # build, install, Pixel AVD Maestro smoke
mise run deploy:android       # build, install and verify on the Moto G85 5G
mise run deploy:android:test  # same, with local SSH form defaults
```

For password-only test setup, create the ignored `.env.android-test` once:

```dotenv
VITE_SHITTY_TEST_HOST=192.168.0.10
VITE_SHITTY_TEST_USERNAME=user
VITE_SHITTY_TEST_PORT=22
```

`deploy:android:test` bakes those non-secret values into the debug APK as
editable form defaults, selects password authentication and focuses the empty
password field. It never reads or stores a password. Host and username remain
extractable from the test APK, so do not put credentials in this file.

`deploy:android` ignores emulators, requires exactly one connected device with
the recorded Motorola identity and ARM64 ABI, and passes its serial only to the
install and launch subprocesses. The serial is redacted from command output.

Gboard is the MVP mobile-keyboard target. Tap the connected terminal to show
it; drag vertically to navigate classic terminal scrollback without opening
the keyboard. The current guarded zsh-first policy launches an instrumented
zsh whenever the remote account has zsh available, regardless of its default
login shell. Editing, running and completed primary-screen commands share one
full-height ShittyUI DOM feed. Ordinary output reflows; the remaining MVP
renderer work adds a coordinate-preserving HTML surface for cursor-addressed
state inside the active block. Canvas remains the rigid presentation for
classic Terminal, compatibility and alternate-screen TUIs. Use the header
selector, its title-area swipe, or the settings button after `^C` in the
horizontally scrolling terminal key row to switch presentations. While
connected, the compact top bar defaults to visible in portrait and hidden in
landscape; settings stores a separate preference for each orientation. The
disconnected connection screen keeps the bar visible. Alternate-screen
applications temporarily force Terminal presentation without changing that
selection. The final MVP proof runs regular-mode Pi in one ShittyUI block;
fullscreen Pi remains the Canvas fallback. zmx was the local VT-probing tool,
while persistent sessions, reconnect UX, mosh and profiles remain later
transport work. If zsh is unavailable, the account's untouched login shell
retains classic Ghostty behavior. Sending terminal input returns the classic
viewport to live output.

Android hides the status bar while leaving navigation and the IME alone. A
system swipe can reveal the status bar transiently. Input uses the WebView's
hidden textarea; a native Android `InputConnection` is reserved for
reproducible Gboard composition or deletion failures that the WebView cannot
represent correctly. The accepted IME sizing model and physical test are
recorded in [docs/learnings/android-ime.md](docs/learnings/android-ime.md).

## Why "shitty"?

It rhymes with ghostty. The name was previously used by an AI-coding
terminal experiment; that code lives on, archived, at
[frangonf/shitty-experiment](https://github.com/frangonf/shitty-experiment).

## License

AGPL-3.0-only. This keeps Warp (same license) available as a behavioral
reference for block lifecycle edge cases without importing its terminal model.
The bundled CaskaydiaMono Nerd Font Mono faces remain under the SIL Open Font
License 1.1; provenance and checksums are recorded in
[`src/assets/fonts/README.md`](src/assets/fonts/README.md).
