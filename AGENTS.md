# shitty development guide

## Toolchain

Use mise as the command entry point and version manager. Refer to [mise.toml](mise.toml), dependency manifests and lockfiles for pins. Keep tool versions out of Markdown.

Install the pinned tools and project dependencies.

```bash
mise install
mise run setup:linux   # desktop build + emulator packages (Debian/Ubuntu)
mise run install
mise run hooks:install
```

The application is one React/Vite frontend in `src/` and one Tauri/Rust crate in `src-tauri/`. Run `mise run verify` before opening a PR. GitHub Actions requires two jobs on `ubuntu-26.04`: `Workflow policy` runs actionlint and zizmor, and `Project checks` runs the Dagger module in `ci/`. Full runs check frontend and Rust in parallel, including `pnpm audit -r` and `pnpm check:tauri` on the frontend. `ci/src/scope.sh` selects formatting for docs alone and the frontend suite for web-only edits. Keep the scope rules and Rust input list in `ci/src/index.ts` in sync with any new shared inputs. The local `verify` task omits the dependency audit.

## Development and checks

- `mise run dev` — run the Tauri desktop development shell.
- `mise run dev:web` — run the React UI in a browser (snapshot demo falls back to the client-side twin).
- `mise run format` — format frontend, documentation and Rust files.
- `mise run lint` — run Oxlint, Clippy, shellcheck, `zsh -n`, actionlint and strict `zizmor --pedantic --no-ignores .github`.
- `mise run typecheck` — type-check the frontend and repository scripts.
- `mise run test` — run frontend, tooling and Rust tests.
- `mise run build` — build the frontend and Rust/Tauri crate.
- `mise run verify` — check formatting, lint, type-check, test and build.
- `mise run ci:dagger` — reproduce the containerized `Project checks` job locally.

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

- M1's secure SSH connection path is complete enough for product work. Limit SSH changes to correctness and security fixes until ShittyUI is proven; broader SSH work resumes alongside mosh. The approved narrow exception covers private-key import, Android device-authenticated vault storage and credential saving, cross-platform `Server bookmarks`, in-app multi-session switching (`Sessions` and Android's `SessionIndicatorService` in `src-tauri/src/session_indicator.rs`, `src-tauri/android/`, and `scripts/android-manifest.ts`), plus planned Rust-generated Ed25519 keys and public-key management/install. Follow `docs/ssh-keys.md` for shipped behavior and `docs/server-key-management.md` for the unified implementation and UX plan; do not broaden this into transport persistence or session restoration work.
- ShittyUI is the user-facing name and core differentiator: a full-height, conversation-style mobile command workspace with reliable touch/Gboard interaction and addressable, reflowable primary-screen command results. Follow `docs/shitty-ui-conversation.md`; “block” remains an internal implementation term.
- Zsh is the only active ShittyUI integration for the MVP. Keep the existing Bash integration inactive for future shell selection, and fall back to the untouched login shell when zsh is unavailable.
- Keep classic Ghostty scrollback as the compatibility path for unsupported or unintegrated shells.

## Boundaries

- Rust owns VT emulation, SSH transport, OSC interception and the block layer. React consumes decoded snapshots and versioned semantic feed state; it never parses escape bytes, owns the shell editing buffer or talks to the network.
- Integrated primary-screen ShittyUI visibly presents one DOM conversation for editing, running and completed blocks. Canvas remains active and correctly sized underneath but is visible only for Terminal mode, alternate-screen applications and compatibility fallback.
- The snapshot format is a contract: Rust (`src-tauri/src/engine/snapshot.rs`) and TypeScript (`src/terminal/snapshot.ts`) codecs move in the same commit and bump `version` together on breaking changes.
- Alt-screen content is always rendered as a rigid grid and never reflowed. Resizes preserve existing cells, blank newly exposed cells and let the remote application repaint.
- Keep the single-crate, single-frontend layout until measured needs justify another package.
- Keep Android end-to-end coverage small. Prefer Rust and React tests for domain behavior, and reserve Maestro for critical installed-app journeys. Maestro stories are written for the pinned Pixel 9 AVD only; use visible text or stable accessibility identifiers, never coordinates or fixed sleeps.
- Renderer experiments and display modes (such as `eInk` / `shitty:renderer:eInk`) go through named feature flags in `src/terminal/rendererFlags.ts` (`shitty:renderer:*`), never ad-hoc query-param reads in components.
