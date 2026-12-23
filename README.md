# shitty

![shitty app icon](src-tauri/icons/128x128.png)

A hybrid SSH terminal: Rust core, Warp-style blocks, webbish UI

> [!WARNING]
> Full vibe-coded slop with high-level supervision and human QA, made to explore tauri mobile dev, libghostty and vt shenanigans. Provided as-is, not for production, breaking changes, shitty-experiment.

## Overview

shitty is a desktop and Android SSH terminal built on pinned
[libghostty-vt](https://github.com/ghostty-org/ghostty), Ghostty's terminal
emulation library. The Rust core manages SSH, feeds terminal output to Ghostty,
tracks the shell lifecycle and encodes input. [React](https://react.dev) renders
versioned snapshots in either the classic **Terminal** grid or **ShittyUI**, a
conversation-style workspace for commands and results on supported zsh sessions.

Two projects inform the design. [Warp](https://github.com/warpdotdev/warp) is
the behavioral reference for command blocks and their lifecycle.
[Chuchu](https://github.com/jossephus/chuchu), an Android SSH client built on
libghostty, informs Ghostty's single-threaded ownership, Unicode-aware snapshots,
Android input and frame batching.

The project targets phone-first terminal work with touch, Gboard, shell commands,
terminal apps and coding agents over SSH. In ShittyUI, a primary-screen app such
as the [Pi coding agent](https://github.com/earendil-works/pi) in regular mode can
render inside its command block. Cursor-addressed output keeps its terminal
coordinates, and cursor-hidden frames reflow one line per terminal row.
Alternate-screen apps and sessions without shell integration use the classic
grid.

You can switch between live SSH sessions and
[save server profiles on Android or server bookmarks on desktop and Android](docs/ssh-keys.md).
In **Settings**, choose a **Default view** and set **Appearance** to System,
Dark or Light. On BOOX hardware, Android debug builds also offer **E-ink**
with a manual **Refresh display** action. Fast scrolling, regional refresh
and clean refresh after large redraws are independent experiments that start
off. Firmware support varies.
See the [roadmap](docs/roadmap.md) for MVP acceptance and deferred transport work.

## Run locally

Install [mise](https://mise.jdx.dev/) and run these commands from the checkout. [mise.toml](mise.toml) defines the toolchain.

```sh
mise install
mise run setup:linux # Debian/Ubuntu system packages
mise run install
```

Run `mise run dev` to open the desktop app at the SSH connection screen.

For Android, run `mise run android:init` once before using an emulator or phone.

- **Emulator.** `mise run test:android:avd` prepares the pinned emulator, installs the app and runs the launch smoke test.
- **Phone.** Connect a phone with ADB and run `mise run deploy:android`. Set `ANDROID_SERIAL` if multiple phones are connected.

## Development

See [AGENTS.md](AGENTS.md) for development commands and repo conventions. Run `mise run verify` for native checks. With Docker running, use `mise run ci:dagger` to reproduce the full [Dagger](https://docs.dagger.io/) suite. It runs the frontend and Rust checks in parallel, including `pnpm audit -r` and `pnpm check:tauri`.

GitHub Actions always runs `Workflow policy` and `Project checks`. For changes limited to `README.md`, `AGENTS.md` or Markdown under `docs/`, `Project checks` runs formatting only. Changes to `src/`, `index.html`, `vite.config.ts` or `vitest.config.ts` (with or without those docs) run the frontend suite. Other changes and manual runs get the full suite.

[Issues](https://github.com/frangonf/shitty/issues) are welcome (pull requests are currently restricted to collaborators; report security issues privately via GitHub Security Advisories).

## License

[AGPL-3.0-only](LICENSE). See the [font credits](src/assets/fonts/README.md) for the bundled font license.
