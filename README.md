# shitty

![shitty app icon](src-tauri/icons/128x128.png)

A mobile SSH terminal with a Rust core and a React frontend.
See the [review plan](docs/review.md) for the frozen test build, optional
ShittyUI reader and pending device checks.

> [!WARNING]
> Full vibe-coded slop with high-level supervision and human QA, made to explore tauri mobile dev, libghostty and vt shenanigans. Provided as-is, not for production, breaking changes, shitty-experiment.

## Overview

shitty is a desktop and Android SSH terminal built on pinned
[libghostty-vt](https://github.com/ghostty-org/ghostty), Ghostty's terminal
emulation library. The Rust core manages SSH, feeds terminal output to Ghostty,
tracks the shell lifecycle and encodes input. [React](https://react.dev) renders
versioned snapshots in the classic **Terminal** grid. Ordinary SSH starts
the server's login shell. The conversation view and its zsh integration
are an experimental build option.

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
On Linux and macOS, [**Open local shell**](docs/local-sessions.md)
starts an interactive terminal on this computer.
On Android, [**Local shell with Termux**](docs/local-sessions.md#android-with-termux)
opens an interactive Termux shell without an SSH server.
In a live SSH session, use [**Settings → Port forwarding**](docs/ssh-forwarding.md)
to forward a TCP port for that connection.
In **Settings**, set **Appearance** to System, Dark or Light. On BOOX
hardware, Android debug builds also offer **E-ink** with a manual **Refresh
display** action. Fast scrolling, regional refresh and clean refresh after
large redraws are independent experiments that start off. Firmware support
varies.

ShittyUI supports history search, pins and result actions. Android also
supports generating and installing public keys. You can
[join NetBird inside the Android app](docs/netbird.md), remember the device
and select peers by name for SSH and Mosh. Choose a named zmx session for
remote persistence, enable **Mosh roaming** for network changes during
a live session, or open **Settings → Pi coding agent** over SSH for a separate
structured Pi conversation. See the [roadmap](docs/roadmap.md) for remote
requirements, recovery behavior and pending device acceptance.

## Run locally

Install [mise](https://mise.jdx.dev/) and run these commands from the checkout. [mise.toml](mise.toml) defines the toolchain.

```sh
mise install
mise run setup:linux # jdix sandbox and emulator packages (Debian/Ubuntu)
mise run install
```

On Linux, [jdix](https://jdix.jdx.dev/) supplies GTK, WebKitGTK and the other
desktop libraries from [flake.nix](flake.nix). The first desktop build puts
about 5 GB in `~/.jdix`. You don't need to install Nix.

Run `mise run dev` to open the desktop app at the SSH connection screen.
To explore ShittyUI independently, run `mise run dev:reader` and open
[the two-reader example](http://127.0.0.1:1422/). It runs from
[private packages](docs/shittyui-extraction.md) using local sample data.

Use `mise run dev:web` for the SSH client frontend.
Open [ShittyUI Playground](http://127.0.0.1:1420/playground.html) while
that server is running to replay a session, inspect events or test missing
updates. It accepts [local JSON recordings](docs/shitty-ui-protocol.md).
SSH connections and saved credentials require the desktop or Android app.

To exercise the experimental integration, launch a separate build with
`VITE_SHITTYUI_PREVIEW=1 mise run dev`. This opts into both the view selector
and the remote zsh bootstrap. Normal builds leave saved preview preferences
untouched. In preview builds, tap the current view on narrow screens to switch between
**Terminal** and **ShittyUI**. The header shows **Terminal** during fallback.
For multiline input in a running app such as Pi, tap **Shift** then **Enter**
on the key row.

For Android, run `mise run android:init` once before using an emulator or phone.

- **Emulator.** `mise run test:android:avd` prepares the pinned emulator, installs the app and runs the launch smoke test.
- **Phone.** Connect a phone with ADB and run `mise run deploy:android`. Set `ANDROID_SERIAL` if multiple phones are connected.

## Development

See [AGENTS.md](AGENTS.md) for development commands and repo conventions. Run `mise run verify` for native checks. With Docker running, use `mise run ci:dagger` to reproduce the full [Dagger](https://docs.dagger.io/) suite. It runs the frontend and Rust checks in parallel, including `pnpm audit -r` and `pnpm check:tauri`.

GitHub Actions always runs `Workflow policy`, `Project checks` and `Android build`. For changes limited to `README.md`, `AGENTS.md` or Markdown under `docs/`, `Project checks` runs formatting only. Changes to `src/`, `index.html`, `vite.config.ts` or `vitest.config.ts` (with or without those docs) run the frontend suite. Other changes and manual runs get the full suite and compile the Rust library and NetBird bridge for Android; otherwise `Android build` passes without building.

[Issues](https://github.com/frangonf/shitty/issues) are welcome (pull requests are currently restricted to collaborators; report security issues privately via GitHub Security Advisories).

## License

[AGPL-3.0-only](LICENSE). See the [font credits](src/assets/fonts/README.md) for the bundled font license.
