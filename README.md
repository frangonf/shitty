# shitty

![shitty app icon](src-tauri/icons/128x128.png)

A hybrid SSH terminal: Rust core, Warp-style blocks, webbish UI

> [!WARNING]
> Full vibe-coded slop with high-level supervision and human QA, made to explore tauri mobile dev, libghostty and vt shenanigans. Provided as-is, not for production, breaking changes, shitty-experiment.

> [!NOTE]
> Pinned tool versions live in [`mise.toml`](mise.toml). CI runs on self-hosted Linux runners, and Android testing targets the Pixel 9 API 36 emulator plus a Motorola Moto G85 5G with Gboard.

## Overview

shitty is an SSH terminal built as a wrapper around pinned
[`libghostty-vt`](https://github.com/ghostty-org/ghostty). It connects to a
remote SSH host, renders the terminal with Ghostty and turns primary-screen
shell work into a mobile conversation workspace called ShittyUI. The Rust core
owns SSH transport, VT interpretation, shell lifecycle and input encoding.
[React](https://react.dev) renders versioned snapshots and sends input back
through the existing Ghostty encoders.

Two projects inform the design. [Warp](https://github.com/warpdotdev/warp) is
the behavioral reference for command-block lifecycle edge cases and the
Warp-style block model. [Chuchu](https://github.com/jossephus/chuchu), an
Android SSH client also built on libghostty, is the behavioral reference for
single-threaded Ghostty ownership, Unicode-aware snapshots, Android input and
frame batching. Both are references only; the implementation imports neither
terminal model.

The project targets phone-first terminal work: shell commands, primary and
alternate-screen TUIs and coding agents over SSH. The current implementation
provides secure SSH transport, the Ghostty VT core, touch and Gboard
interaction, zsh-first shell semantics and the full-height ShittyUI feed. A
running primary-screen application such as the
[Pi coding agent](https://github.com/earendil-works/pi) in regular mode renders
from the decoded terminal snapshot inside its command block: cursor-addressed
state keeps terminal coordinates as HTML, and a cursor-hidden frame reflows one
line per terminal row. Alternate-screen applications and unintegrated shells
keep the rigid Canvas presentation.

Remaining MVP acceptance and deferred transport work are tracked in
[the product roadmap](docs/roadmap.md).

## Table of contents

- [Overview](#overview)
- [Prerequisites](#prerequisites)
- [Install](#install)
- [Quickstart](#quickstart)
  - [Desktop](#desktop)
  - [Android](#android)
- [Configuration](#configuration)
- [Architecture](#architecture)
  - [Stack](#stack)
  - [Layout](#layout)
- [Notes and caveats](#notes-and-caveats)
- [Contributing](#contributing)
  - [CI](#ci)
- [License](#license)

## Prerequisites

- [mise](https://mise.jdx.dev) installs every pinned tool:
  [Node.js](https://nodejs.org) 26.13.0, [pnpm](https://pnpm.io) 12.18.0,
  [Rust](https://www.rust-lang.org) 1.99.1 with rustfmt and clippy,
  [Zig](https://ziglang.org) 0.15.2 (required by Ghostty), [Temurin JDK](https://adoptium.net) 17,
  [Android SDK](https://developer.android.com/tools) 23,
  [Dagger](https://dagger.io) 0.21.11, [hk](https://github.com/jdx/hk),
  [Maestro](https://maestro.mobile.dev) and the workflow linters.
- Linux desktop builds need GTK, WebKitGTK and related packages.
  `mise run setup:linux` installs them on Debian and Ubuntu; macOS uses system
  frameworks.
- Android work needs an emulator or a USB device with debugging enabled.
  `mise run android:doctor` checks Java, the Android SDK, adb and the Tauri
  CLI. `mise run android:avd:doctor` checks the Pixel 9 AVD and host
  acceleration.

## Install

```bash
mise install
mise run setup:linux   # Debian/Ubuntu packages for desktop builds and the emulator
mise run install       # pnpm and cargo dependencies from lockfiles
mise run hooks:install # repository git hooks
```

`mise run install` runs `pnpm install --frozen-lockfile` and
`cargo fetch --locked`. Run `mise run setup:linux` once per machine; it exits
early when every package is present.

## Quickstart

### Desktop

```bash
mise run dev
```

Expected result: a native window opens on the SSH connection screen. Use
`mise run dev:web` to serve the React UI in a browser for renderer work.

### Android

For the pinned Pixel 9 emulator:

```bash
mise run android:init     # SDK components, ARM64 Rust target and generated project
mise run android:avd:init # Pixel 9 API 36 AVD
mise run test:android:avd # build, install, launch and run the Maestro smoke
```

Expected result: the debug app installs and launches on the AVD, and the
Maestro launch smoke passes.

For a physical device:

```bash
mise run dev:android    # Tauri Android development build
mise run deploy:android # ARM64 debug APK, install, cold launch and verify
```

`mise run deploy:android` ignores emulators and requires exactly one connected
device with the recorded Motorola identity and an ARM64 ABI. It passes the
serial only to the install and launch subprocesses and redacts it from command
output.

While an SSH session is connected, tap the app icon in the top bar to
minimize. If the top bar is hidden, choose **Minimize app** in Settings.
Allow Android notifications to see the number of active sessions and tap
the notification to return. Android keeps the app in a foreground service
while sessions are active and clears the notification when the last one ends.

## Configuration

`mise run deploy:android:test` pre-fills the debug connection form from the
ignored `.env.android-test` file. Create it once:

```dotenv
VITE_SHITTY_TEST_HOST=192.168.0.10
VITE_SHITTY_TEST_USERNAME=user
VITE_SHITTY_TEST_PORT=22
```

| Variable                    | Default | Purpose                                         |
| --------------------------- | ------- | ----------------------------------------------- |
| `VITE_SHITTY_TEST_HOST`     | none    | Host pre-filled in the test connection form     |
| `VITE_SHITTY_TEST_USERNAME` | none    | Username pre-filled in the test connection form |
| `VITE_SHITTY_TEST_PORT`     | `22`    | SSH port pre-filled in the test connection form |

> [!WARNING]
> `deploy:android:test` bakes these non-secret values into the debug APK as
> editable form defaults, selects password authentication and focuses the
> empty password field. It never reads or stores a password. The host and
> username stay extractable from the test APK, so keep credentials out of
> `.env.android-test`.

## SSH keys

Choose **Private key** to import an OpenSSH/PEM private-key file or paste one.
On Android 11+ with a secure screen lock, you can name and save a key, select it
on future connections, and delete it. Saving and use require device
authentication; SSH-key passphrases are never saved. Other platforms retain
runtime-only import/paste. See [SSH keys](docs/ssh-keys.md) for storage boundaries,
limits and verification.

## Architecture

### Stack

- [Tauri](https://tauri.app) v2 for desktop and Android, with one Rust crate
  in `src-tauri`.
- Pinned `libghostty-vt` on a dedicated actor thread per terminal session.
- Pinned [russh](https://github.com/Eugeny/russh) transport with TOFU
  known-host verification.
- Versioned binary terminal snapshots and a versioned ShittyUI lifecycle
  snapshot, mirrored by Rust and TypeScript codecs.
- React 19, [Vite](https://vite.dev) and [Tailwind](https://tailwindcss.com)
  for the ShittyUI DOM and live primary-screen HTML surfaces, plus Canvas2D for
  Terminal, alternate-screen and compatibility presentation.
- Bundled [CaskaydiaMono Nerd Font Mono](https://www.nerdfonts.com) faces for
  single-cell icons in Neovim and shell prompts.
- Keyboard, paste and hidden-textarea IME input encoded by Ghostty.
- mise, pnpm, hk, Dagger CI and Maestro on a pinned Pixel 9 AVD.

### Layout

```text
bootstrap/     zsh integration and the inactive bash integration
ci/            Dagger module with the containerized quality gates
docs/          specs, architecture decisions, learnings and the roadmap
scripts/       Node tooling for Android deployment and bootstrap tests
src/           React frontend: feed, live VT surfaces, Canvas, input and settings
src-tauri/     Rust crate: SSH, Ghostty actor, snapshots, blocks and IPC
test-fixtures/ deterministic VT fixtures shared by Rust and TypeScript tests
.maestro/      Pixel 9 AVD smoke flows
```

## Notes and caveats

- **Dependencies.** [Dependency maintenance](docs/dependency-maintenance.md) records
  compatibility holds and unresolved upstream Rust security advisories.
- **Shell integration.** The MVP integration is zsh-first: shitty launches an
  instrumented interactive zsh whenever the remote account has zsh,
  independent of the configured login shell. The Bash integration stays in the
  repository but inactive. When zsh is unavailable, shitty starts the
  untouched login shell and presents the classic Terminal.
- **Presentations.** ShittyUI and Terminal are reversible primary-screen
  presentations. Alternate-screen applications temporarily force the rigid
  Canvas. Editing, running and completed commands share the ShittyUI feed.
- **Gboard.** Gboard is the MVP mobile keyboard target. Tap the Terminal grid
  or the ShittyUI composer to open it. Use Android Back to dismiss it.
  Use **Settings → Key row** to show the extra keys always, with the on-screen
  keyboard, or never. Settings is available on the connection screen and
  during a session.
  [Android keyboard controls and layout](docs/learnings/android-ime.md)
- **Android system bars.** On Android 15 the status bar stays visible to avoid
  a white strip when Gboard opens. The status bar also stays visible while
  SSH sessions are active. The app header has its own **Settings → Top bar**
  control.
- **Icons.** The app icon source is `shitty_logo.png`. After changing it, run
  `pnpm tauri icon icon-manifest.json` and commit the regenerated
  `src-tauri/icons/` assets. Android init and build copy those icons into the
  generated native project.
- **VT probing.** [zmx](https://github.com/neurosnap/zmx), a persistent
  terminal session tool, was the local probe used to study Pi regular and
  fullscreen terminal behavior. It is a development instrument only;
  persistent sessions belong to the deferred transport work.

## Contributing

The development guide is [AGENTS.md](AGENTS.md), which lists the toolchain
commands, repository boundaries and testing expectations. Run
`mise run verify` before opening a pull request; it formats, lints,
type-checks and tests the repository.

Report bugs and ask questions in
[GitHub Issues](https://github.com/frangonf/shitty/issues). Pull requests
against `main` are accepted.

### Cleanup

Stop builds and development servers before cleaning:

```bash
mise run clean:rust  # this project's Rust build output and mbx workspace state
mise run clean:web   # frontend dependencies and build output
mise run cache:trim  # machine-wide mbx cache objects; default budget: 50MiB
mise run clean      # all of the above; also cleans Android/Gradle artifacts
```

`cache:trim` replaces `clean:mbx`. Override its budget with
`MBX_MAX_SIZE=1GiB mise run cache:trim`. Cache-object trimming is machine-wide;
mbx garbage collection can also prune targets under its separate size and age policies. `clean:rust` explicitly
removes this project's target without cleaning other projects' targets.

`clean` also trims the shared mbx object cache. These tasks retain source files,
lockfiles and application data. After `clean:web` or `clean`, run
`mise run install` before building again.

### CI

GitHub Actions runs the checks as native mise-driven jobs with a Mr.
Boxington closure riding the Actions cache, so Rust compiles stay warm
between runs. The Dagger module in `ci/` is kept as a local clean-room
runner (`mise run ci:dagger`), not as CI. It is best-effort and not
validated by any workflow; expect it to drift until used. If Dagger
gains cache persistence on ephemeral runners or the project moves
forges, re-enabling it in CI is one workflow job.

## License

[AGPL-3.0-only](LICENSE). The license keeps
[Warp](https://github.com/warpdotdev/warp), which uses the same license,
available as a behavioral reference for block lifecycle edge cases.
[Chuchu](https://github.com/jossephus/chuchu) is MIT-licensed and serves only
as a behavioral reference. The bundled CaskaydiaMono Nerd Font Mono faces are
under the SIL Open Font License 1.1; provenance and checksums live in
[the font README](src/assets/fonts/README.md).
