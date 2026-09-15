# shitty

A mobile-first SSH terminal with a Rust core and web UI.

**Status:** M1 in progress. The app has a Ghostty-backed terminal actor,
binary snapshot renderer, semantic input path, explicit SSH host-key trust and
russh session lifecycle. Android APK/IME compatibility testing is the current
integration gate. See [docs/ADR-0001-architecture.md](docs/ADR-0001-architecture.md).

## Stack

- Tauri v2 for desktop and Android, with one Rust crate in `src-tauri`
- pinned `libghostty-vt` on a dedicated thread per terminal session
- pinned `russh` transport with TOFU known-host verification
- versioned binary snapshots mirrored by Rust and TypeScript codecs
- React 19 + Vite + Tailwind and a DPR-aware Canvas2D grid renderer
- semantic keyboard, paste and hidden-textarea IME input encoded by Ghostty
- mise + pnpm + hk + Dagger CI + Maestro on a pinned Pixel 9 AVD

Blocks, shell bootstrap, DOM reflow, agent features, Kitty images, mosh and
multi-session UI are deliberately deferred until ordinary terminal and TUI
compatibility is solid.

## Quick start

```bash
mise install
mise run setup:linux   # Linux only; desktop build + emulator packages
mise run install
mise run hooks:install
mise run dev           # desktop shell
```

Android (device or emulator):

```bash
mise run android:init
mise run android:avd:init
mise run test:android:avd   # build, install, Pixel AVD Maestro smoke
mise run deploy:android     # build, install and verify on the Moto G85 5G
```

`deploy:android` ignores emulators, requires exactly one connected device with
the recorded Motorola identity and ARM64 ABI, and passes its serial only to the
install and launch subprocesses. The serial is redacted from command output.

Gboard is the MVP mobile-keyboard target. Input uses the WebView's hidden
textarea; a native Android `InputConnection` is reserved for reproducible
Gboard composition or deletion failures that the WebView cannot represent
correctly.

## Why "shitty"?

It rhymes with ghostty. The name was previously used by an AI-coding
terminal experiment; that code lives on, archived, at
[frangonf/shitty-experiment](https://github.com/frangonf/shitty-experiment).

## License

AGPL-3.0-only. This keeps the Warp source (same license) usable as a
reference and parts bin for the future block layer.
