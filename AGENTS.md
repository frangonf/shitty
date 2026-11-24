# shitty development guide

## Toolchain

Use mise as the command entry point and version manager. Install the pinned tools and project dependencies with:

```bash
mise install
mise run setup:linux   # desktop build + emulator packages (Debian/Ubuntu)
mise run install
mise run hooks:install
```

The application is one React/Vite frontend in `src/` and one Tauri/Rust crate in `src-tauri/`. CI runs native mise-driven jobs in GitHub Actions; the Dagger module in `ci/` is a best-effort local clean-room runner and is not validated by CI.

## Common commands

- `mise run dev` — run the Tauri desktop development shell.
- `mise run dev:web` — run the React UI in a browser (snapshot demo falls back to the client-side twin).
- `mise run android:sdk` — install the pinned Android SDK components through `sdkmanager`.
- `mise run android:doctor` — check Java, Android SDK/NDK and Tauri discovery.
- `mise run android:init` — install the ARM64 Rust target and generate Android.
- `mise run android:avd:init` — install and create the pinned Pixel 9/API 36 AVD.
- `mise run android:avd:doctor` — check that AVD and host acceleration.
- `mise run android:device` — reuse a device or start and wait for an emulator.
- `mise run dev:android` — run the Tauri Android development build on a connected device.
- `mise run build:android` — build a debug APK for the connected device's ABI.
- `mise run distribute:android` — build and send a debug ARM64 APK to explicit testers in [personal Firebase App Distribution](docs/android-distribution.md).
- `mise run install:android` — install the latest debug APK on one ready device.
- `mise run deploy:android` — build ARM64, install, cold-launch and verify on the Moto G85 5G.
- `mise run deploy:android:test` — run that deployment with ignored `.env.android-test` host/user/port defaults baked into the debug connection form; test credentials are never baked in; explicitly saved keys use the device-authenticated vault.
- `mise run test:android` — build, install and run the Maestro launch smoke on a device.
- `mise run test:android:avd` — run that smoke on the pinned Pixel 9 AVD (the supported way).
- `mise run test:android:keys` — build and run native key-vault tests on the pinned Pixel AVD; `SHITTY_KEY_TEST_PIN` enables the real PIN round trip on a disposable secured emulator.
- `mise run test:android:rerun` — rerun the smoke against the installed app.
- `mise run clean:android` — remove generated Android build artifacts.
- `mise run clean:rust` — remove desktop and Android Rust builds and mbx workspace state.
- `mise run clean:web` — remove frontend dependencies and Vite build output.
- `mise run cache:trim` — trim shared mbx cache objects to `MBX_MAX_SIZE` (default `50MiB`); mbx target pruning follows separate policies.
- `mise run clean` — remove Gradle/Android, Rust and web artifacts and frontend dependencies, then trim the shared mbx cache. Cache trimming is machine-wide; run cleanup with builds and development servers stopped.
- `mise run format` — format frontend, documentation and Rust files.
- `mise run lint` — run Oxlint, Clippy, shellcheck, actionlint and zizmor.
- `mise run typecheck` — type-check the frontend and repository scripts.
- `mise run test` — run frontend, tooling and Rust tests.
- `mise run build` — build the frontend and Rust/Tauri crate.
- `mise run verify` — run every local quality gate.
- `mise run ci:dagger` — run the containerized checks locally (best-effort mirror of CI, not CI-validated).

## Gotchas

- **mbx + Tauri**: `src-tauri/.mbx.toml` disables mbx's cached build-script execution. Tauri 2.x propagates its core ACL manifests to downstream build scripts via colon-keyed `links` metadata (`DEP_TAURI_CORE:path__CORE_PLUGIN___PERMISSION_FILES_PATH`), and mbx's replay drops those env vars, which makes `tauri::generate_context!` panic with `SetPermissionNotFound { permission: "core:path:default" }`. If you nuke `target/` and the panic comes back, verify that file still exists and is next to `Cargo.toml`.
- **`dynamic-acl`**: tauri 2.11's default features include `dynamic-acl`, which routes permission resolution through the runtime `acl` crate instead of the build-script manifests we generate. We build with `default-features = false` and re-list the defaults we need so static resolution keeps working with `tauri-build` 2.6.

## Product direction

- M1's secure SSH connection path is complete enough for product work. Limit SSH changes to correctness and security fixes until ShittyUI is proven; broader SSH work resumes alongside mosh. The approved narrow exception covers private-key import, Android device-authenticated storage, Rust-generated Ed25519 keys, public-key management/install and saved server profiles with explicitly saved passwords/passphrases. Follow `docs/ssh-keys.md` for shipped behavior and `docs/server-key-management.md` for the unified implementation and UX plan; do not broaden this into transport or session restoration work.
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
- Renderer experiments go through named feature flags in `src/terminal/rendererFlags.ts` (`shitty:renderer:*`), never ad-hoc query-param reads in components.
