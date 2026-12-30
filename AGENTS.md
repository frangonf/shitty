# shitty development guide

## Toolchain

Use mise as the command entry point and version manager. Refer to [mise.toml](mise.toml), dependency manifests and lockfiles for pins. Keep tool versions out of Markdown.

Install the pinned tools and project dependencies.

```bash
mise install
mise run setup:linux   # jdix sandbox + emulator packages (Debian/Ubuntu)
mise run install
mise run hooks:install
```

On Linux, `flake.nix` supplies the desktop system libraries through jdix. The Rust, `dev` and NetBird relay tasks enter that shell themselves; run other desktop commands as `mise exec -- jdix dev -- <command>` (add `--gpu` before `--` to open windows), including the editor if rust-analyzer needs to run build scripts. Desktop binaries built this way link to `~/.jdix` and only run on that machine. CI installs the equivalent Debian packages in `ci/src/index.ts`, so add new system libraries in both places. macOS uses its system frameworks.

The application is one React/Vite frontend in `src/` and one Tauri/Rust crate in `src-tauri/`. Two parts sit beside it:

- `src/shittyui/{core,react,xterm,project}` are private pnpm workspace packages, imported as `@shittyui/core`, `@shittyui/react`, `@shittyui/xterm` and `@shittyui/potty`. The other directories under `src/shittyui/` hold examples, protocol schemas and fixtures.
- `netbird/` is a Go bridge that `src-tauri/build.rs` compiles into Android builds. Desktop builds skip it unless `SHITTY_NETBIRD_LAB=1`.

Run `mise run verify` before opening a PR. GitHub Actions runs three jobs on `ubuntu-26.04`: `Workflow policy` runs actionlint and zizmor, `Project checks` runs the Dagger module in `ci/`, and `Android build` uses that module to compile the Rust library and NetBird bridge for ARM64. Full runs check frontend and Rust in parallel, including `pnpm audit -r` and `pnpm check:tauri` on the frontend and the NetBird bridge and two-peer connection tests on the Rust side. `ci/src/scope.sh` selects formatting for docs alone and the frontend suite for web-only edits. Keep the scope rules and the Rust input list in `ci/src/index.ts` in sync with any new shared inputs, and add new workspace packages to its frontend install step. The local `verify` task omits the dependency audit.

## Development and checks

- `mise run dev` — run the Tauri desktop development shell.
- `mise run dev:web` — run the React UI in a browser (snapshot demo falls back to the client-side twin).
- `mise run format` — format frontend, documentation and Rust files.
- `mise run lint` — run Oxlint, Clippy, shellcheck, `zsh -n`, actionlint and strict `zizmor --pedantic --no-ignores .github`.
- `mise run typecheck` — type-check the frontend and repository scripts.
- `mise run test` — run frontend, tooling, NetBird bridge and Rust tests.
- `mise run test:netbird` — run the Go bridge tests alone.
- `mise run test:netbird:relay` — run SSH and stock Mosh through two temporary NetBird peers (Linux, needs `mosh-server` and network access).
- `mise run build` — build the frontend and Rust/Tauri crate.
- `mise run verify` — check formatting, lint, type-check, test and build.
- `mise run ci:dagger` — reproduce the containerized `Project checks` job locally.
- `mise run ci:dagger:android` — reproduce the containerized `Android build` job locally.

## ShittyUI builds and examples

Normal builds show the classic terminal. Set `VITE_SHITTYUI_PREVIEW=1` at build time, for example `VITE_SHITTYUI_PREVIEW=1 mise run dev`, to include the conversation view and the remote zsh bootstrap.

- `mise run dev:reader` — build and preview the standalone two-reader example from the packed libraries.
- `mise run build:playground` — build the recording and xterm examples outside the app bundle.
- `mise run pack:shittyui` — pack the private libraries for external hosts.
- `mise run test:potty` and `mise run test:project` — run the browser smoke tests. They need Chromium in `CHROME` and a built [Potty](https://github.com/frangonf/potty) checkout beside this one or in `POTTY_ROOT`. Run `pnpm build:sdk` in that checkout after updating it: these builds import the modules it emits under `dist/`. CI does not run them.

## Android

Run `mise run android:init` on a fresh checkout before building for a phone or running the emulator smoke test.

- `mise run android:sdk` — install the pinned Android SDK components through `sdkmanager`.
- `mise run android:doctor` — check Java, Android SDK/NDK and Tauri discovery.
- `mise run android:init` — install the ARM64 Rust target and generate Android.
- `mise run android:avd:init` — install and create the pinned Pixel 9 AVD.
- `mise run android:avd:doctor` — check that AVD and host acceleration.
- `mise run android:device` — reuse a device or start and wait for an emulator.
- `mise run dev:android` — run the Tauri Android development build on a connected device.
- `mise run build:android` — build a debug APK for the connected device's ABI.
- `mise run distribute:android` — build and send a debug ARM64 APK to explicit testers in [personal Firebase App Distribution](docs/android-distribution.md).
- `mise run install:android` — install the latest debug APK on one ready device.
- `mise run deploy:android` — build for the selected physical phone's ABI, install, cold-launch and verify.
- `mise run deploy:android:test` — bake `VITE_SHITTY_TEST_HOST`, `VITE_SHITTY_TEST_USERNAME` and optional `VITE_SHITTY_TEST_PORT` from `.env.android-test` into the debug form. These values are extractable from the APK. Keep credentials out of the file.
- `mise run test:android` — build, install and run the Maestro launch smoke on a device.
- `mise run test:android:avd` — run that smoke on the pinned Pixel 9 AVD (the supported way).
- `mise run test:android:keys` — build and run native key-vault tests on the pinned Pixel AVD; `SHITTY_KEY_TEST_PIN` enables the real PIN round trip on a disposable secured emulator.
- `mise run test:android:rerun` — rerun the smoke against the installed app.

`deploy:android` and `deploy:android:test` select a sole ready physical device automatically. With multiple phones, use `ANDROID_SERIAL` from `adb devices`. Put a persistent target in Git-ignored `.env.android` with `ANDROID_SERIAL=<serial>`. An `ANDROID_SERIAL` set in the shell takes precedence.

After changing `shitty_logo.png`, regenerate `src-tauri/icons/` with `mise exec -- pnpm tauri icon icon-manifest.json`. The Android tasks copy these assets into the generated project.

## Cleanup

- `mise run clean:android` — remove generated Android build artifacts.
- `mise run clean:rust` — remove desktop and Android Rust builds and mbx workspace state.
- `mise run clean:web` — remove frontend dependencies and Vite build output.
- `mise run cache:trim` — trim shared mbx cache objects to `MBX_MAX_SIZE` (default `50MiB`); mbx target pruning follows separate policies.
- `mise run clean` — remove Gradle/Android, Rust and web artifacts and frontend dependencies, then trim the shared mbx cache. Cache trimming is machine-wide; run cleanup with builds and development servers stopped.

## Gotchas

- Keep cached build-script execution disabled in `src-tauri/.mbx.toml`. mbx replay drops the colon-keyed `DEP_TAURI_CORE:path__CORE_PLUGIN___PERMISSION_FILES_PATH` metadata needed by `tauri::generate_context!`. Check this configuration if a clean Rust build panics with `SetPermissionNotFound { permission: "core:path:default" }`.
- Preserve Tauri's explicit feature set in `src-tauri/Cargo.toml`. It disables `dynamic-acl` so permission resolution uses the build-script manifests.

## Product direction

- The classic Ghostty terminal over ordinary SSH is the default. It starts the account's login shell and must keep working without zsh, zmx, Mosh, NetBird, Pi or Potty.
- These connection features are implemented. Each is opt-in, and physical-device acceptance is still pending:
  - saved servers and bookmarks, vault-backed credentials, SSH key generation and confirmed public-key installation ([current flow](docs/ssh-keys.md), [plan](docs/server-key-management.md));
  - multiple live sessions with an Android activity notification;
  - named zmx workspaces with bounded reconnection, and Mosh roaming ([roadmap](docs/roadmap.md));
  - embedded NetBird on Android ([guide](docs/netbird.md));
  - a structured Pi workspace and read-only Potty job results over SSH ([roadmap](docs/roadmap.md)).
- Limit further transport work to correctness and security fixes until the [combined device acceptance](docs/roadmap.md#combined-acceptance-still-pending) is recorded. Never replay keystrokes after a reconnect, reconnect automatically at app start or store terminal transcripts.
- ShittyUI is the user-facing name and core differentiator: a full-height, conversation-style mobile command workspace with reliable touch/Gboard interaction and addressable, reflowable primary-screen command results. It is an opt-in preview until it is proven on devices. Preview builds must not change which shell a normal build starts. Follow `docs/shitty-ui-conversation.md` for the workspace and `docs/shittyui-extraction.md` for the packages; “block” remains an internal implementation term.
- Zsh is the only active ShittyUI integration, and only in preview builds. Keep the existing Bash integration inactive for future shell selection, and fall back to the untouched login shell when zsh is unavailable.
- Keep classic Ghostty scrollback as the compatibility path for unsupported or unintegrated shells.

## Boundaries

- Rust owns VT emulation, SSH and Mosh transport, zmx, Pi and Potty channels, OSC interception and the block layer. React consumes decoded snapshots and versioned semantic feed state; it never parses escape bytes, owns the shell editing buffer or talks to the network.
- Input to a session is sent one item at a time, in typed order. Route new input paths through the per-session queue in `src/tauriTerminal.ts`.
- In preview builds, integrated primary-screen ShittyUI visibly presents one DOM conversation for editing, running and completed blocks. Canvas remains active and correctly sized underneath but is visible only for Terminal mode, alternate-screen applications and compatibility fallback.
- The snapshot format is a contract: Rust (`src-tauri/src/engine/snapshot.rs`) and TypeScript (`src/terminal/snapshot.ts`) codecs move in the same commit and bump `version` together on breaking changes.
- The [ShittyUI feed protocol](docs/shitty-ui-protocol.md) is experimental but versioned. Change its schemas, vectors and conformance tests in `src/shittyui/protocol/` together. Rust and TypeScript tests share `src/shittyui/fixtures/`.
- `@shittyui/core` has no React, DOM or Tauri dependency. Package entry points do not import app code; the example pages may. Hosts supply input, clipboard writes, sharing and permission prompts.
- Never infer agent events or permission from terminal text. Pi events come from its RPC channel.
- Alt-screen content is always rendered as a rigid grid and never reflowed. Resizes preserve existing cells, blank newly exposed cells and let the remote application repaint.
- Keep one app frontend and one Rust crate. Add another package or native module only when a measured need or an external host justifies it.
- Keep Android end-to-end coverage small. Prefer Rust and React tests for domain behavior, and reserve Maestro for critical installed-app journeys. Maestro stories are written for the pinned Pixel 9 AVD only; use visible text or stable accessibility identifiers, never coordinates or fixed sleeps.
- Renderer experiments (such as `eInkPreview` / `shitty:renderer:eInkPreview`) go through named feature flags in `src/terminal/rendererFlags.ts` (`shitty:renderer:*`), never ad-hoc query-param reads in components. The **Appearance** choice is a user preference stored by `src/terminal/appearance.ts`.
- BOOX panel refresh is an Android debug-build experiment and every option starts off. Rust exposes it in `src-tauri/src/display_refresh.rs`, the Onyx SDK code stays in `src-tauri/android/boox/`, and React reports regions through `src/terminal/booxRefresh.ts`. Keep the SDK out of release builds, and keep `ConversationFeed` free of Tauri imports.
