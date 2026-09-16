# shitty

A mobile-first SSH terminal with a Rust core and web UI.

**Status:** M1 established the Ghostty terminal and secure SSH foundation. M2
now focuses on the differentiating mobile MVP: touch interaction, Gboard,
scrollback and reflowable command blocks. See
[docs/roadmap.md](docs/roadmap.md) and
[docs/ADR-0001-architecture.md](docs/ADR-0001-architecture.md).

## Stack

- Tauri v2 for desktop and Android, with one Rust crate in `src-tauri`
- pinned `libghostty-vt` on a dedicated thread per terminal session
- pinned `russh` transport with TOFU known-host verification
- versioned binary snapshots mirrored by Rust and TypeScript codecs
- React 19 + Vite + Tailwind and a DPR-aware Canvas2D grid renderer
- semantic keyboard, paste and hidden-textarea IME input encoded by Ghostty
- mise + pnpm + hk + Dagger CI + Maestro on a pinned Pixel 9 AVD

The secure SSH path is frozen except for correctness and security fixes while
we prove the mobile block experience. Further SSH product work resumes in the
later transport phase alongside mosh. Agents, Kitty images and multi-session
UI also remain post-MVP.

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

Gboard is the MVP mobile-keyboard target. Tap the connected terminal to show
it; drag vertically to navigate classic terminal scrollback without opening
the keyboard. Sending terminal input returns the viewport to live output.
Input uses the WebView's hidden textarea; a native Android `InputConnection`
is reserved for reproducible Gboard composition or deletion failures that the
WebView cannot represent correctly. The accepted IME sizing model and physical
test are recorded in [docs/learnings/android-ime.md](docs/learnings/android-ime.md).

## Why "shitty"?

It rhymes with ghostty. The name was previously used by an AI-coding
terminal experiment; that code lives on, archived, at
[frangonf/shitty-experiment](https://github.com/frangonf/shitty-experiment).

## License

AGPL-3.0-only. This keeps the Warp source (same license) usable as a
reference and parts bin for the future block layer.
