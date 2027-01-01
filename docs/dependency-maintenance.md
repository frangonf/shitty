# Dependency maintenance

Last reviewed: 2027-01-01.

Find tool pins in [mise.toml](../mise.toml) and [mise.lock](../mise.lock), Node
dependencies in the [workspace lockfile](../pnpm-lock.yaml) and Rust dependencies
in [Cargo.lock](../src-tauri/Cargo.lock).

Use `mise outdated --no-global --bump` for tools and `mise exec -- pnpm outdated -r`
for the frontend. Update exact pins with `pnpm update -r --latest --save-exact`
through mise. Keep `pnpm-workspace.yaml`'s 24-hour `minimumReleaseAge`,
`trustPolicy: no-downgrade`, `blockExoticSubdeps: true`, strict peers,
build-script approvals and integrity checks enabled. Prefer
`pnpm audit -r --fix=update` to overrides when compatible releases resolve the
advisories. No npm overrides or advisory exclusions are currently needed.

Linux desktop libraries come from the nixpkgs revision in
[flake.lock](../flake.lock). Dependabot does not update it here; run
`mise exec -- jdix update`, then `mise run verify`. CI does not use the flake: jdix
needs user namespaces, which default container settings block. The Dagger Rust
container installs the equivalent Debian packages instead.

The Dagger module is separate from the frontend workspace. Its generated SDK is
committed; run `mise exec -- dagger generate -y` after module changes. Its
`ci/pnpm-lock.yaml` and `ci/pnpm-workspace.yaml` are independent of the frontend.
Review supply-chain settings separately when updating `ci/`.

`.github/dependabot.yml` runs weekly grouped `cargo` (`/src-tauri`, minor/patch),
`gomod` (`/netbird`, minor/patch), `npm` (`/`, minor/patch), and `github-actions`
updates with a 7-day cooldown, alongside GitHub's UI **Grouped security updates**.
Dependabot only proposes patch
updates for `tauri`, `tauri-build`, `@tauri-apps/api` and `@tauri-apps/cli`: it
cannot update npm and Cargo in one pull request without merging every npm and
Cargo update into a single group, and the Tauri CLI refuses to build when the
`tauri` crate and `@tauri-apps/api` differ by minor version. Move those packages
across minor and major versions together, by hand, in one pull request;
`pnpm check:tauri` fails the Dagger `Project checks` job whenever the two halves drift.

`.github/workflows/dependabot-automerge.yml` enables auto-merge (squash) on
Dependabot pull requests when every bump is a patch or minor update (patch only
below 1.0); they merge once the required checks pass. Other updates stay open
for manual review. Because the ruleset requires branches to be up to date and
Dependabot only rebases on conflicts, an hourly job merges `main` into
auto-merge pull requests that fell behind. Dependabot stops rebasing a pull
request updated this way; comment `@dependabot recreate` if it needs a fresh one.

That job uses a token from the `frangonf-dependency-bot` GitHub App. When
`GITHUB_TOKEN` updates a pull request, its CI runs wait for manual approval, and
checks from `workflow_dispatch` runs do not satisfy the ruleset. The setup is:

- The App is installed on this repository with read and write access to
  **Contents**, **Pull requests** and **Workflows**. GitHub rejects some updates
  that merge workflow changes without the last one.
- The `dependency-automation` environment accepts deployments from `main` only. It
  holds the variable `DEPENDENCY_BOT_CLIENT_ID` and the secret
  `DEPENDENCY_BOT_APP_PRIVATE_KEY`.

The hourly job fails if the App setup is incomplete or GitHub rejects an update.

CI uses the locked Dagger CLI on GitHub-hosted `ubuntu-26.04` runners.
The Rust container calls Cargo directly. Native local builds still use mbx
through mise; CI does not restore or export mbx archives.

Every frontend run audits the lockfile with `pnpm audit -r`. Rust advisories must also be
reviewed against `src-tauri/Cargo.lock`; a clean npm audit does not cover Rust.

The NetBird bridge pulls most of its Go modules in through NetBird, whose releases
can lag behind security fixes, and Dependabot's weekly update covers only the
direct ones. Check the rest with govulncheck and raise them in `netbird/go.mod`.
Keep cgo enabled: the scan skips the bridge and reports nothing without it.

```bash
cd netbird
CGO_ENABLED=1 mise exec -- go run golang.org/x/vuln/cmd/govulncheck@latest .
```

The tool lockfile targets Linux/glibc and macOS. The pinned hk and mr-boxington
releases publish no macOS Intel builds. Local validation covers Linux and the
pinned Android emulator.

## Compatibility holds

- **pion/stun.** `netbird/go.mod` stays on 3.1.0, because every later release
  needs `pion/transport` 4, which NetBird 0.86.1 does not support. Plain 3.1.0
  can crash on a malformed STUN response
  ([GHSA-34rh-wp3j-6cxc](https://github.com/advisories/GHSA-34rh-wp3j-6cxc)), so
  the build uses a [copy with that fix](../netbird/stun/README.md). Scanners
  compare version numbers and may keep reporting it. Remove the copy when NetBird
  supports 3.1.5 ([netbird#8945](https://github.com/netbirdio/netbird/pull/8945)).
- **golang.org/x/crypto.** `netbird/go.mod` replaces it with 0.59.0. From 0.60 it
  rejects a key that NetBird derives at startup, so the bridge panics on load.
  Remove the replacement when NetBird supports it
  ([netbird#8794](https://github.com/netbirdio/netbird/issues/8794)).
- **Dagger TypeScript.** The Dagger SDK calls `SyntaxKind` and AST helpers at
  runtime. Using the frontend's TypeScript in the Dagger module passed typechecks
  and crashed on function execution. Keep the separate [module pin](../ci/package.json)
  until the SDK supports the frontend compiler at runtime.
- **Zig and Java.** Use the pins in [mise.toml](../mise.toml). Keep Zig aligned
  with the native Ghostty release selected by the Rust binding. Validate
  binding updates on desktop and Android. Keep Temurin on the line supported by
  the generated Android Gradle project and take security updates on that line.
- **Android SDK and NDK.** Use the emulator image and build SDK installed by
  [mise.toml](../mise.toml). CI downloads the same NDK for its Android build, so
  update the name and SHA-256 in [ci/src/index.ts](../ci/src/index.ts) with it.
  The NDK requires API-qualified C compiler targets
  when mbx wraps clang. Keep `CFLAGS` aligned with `bundle.android.minSdkVersion`
  in [tauri.conf.json](../src-tauri/tauri.conf.json). Migrate the emulator image
  together with the acceptance journeys.
- **Tauri.** Use stable releases and preserve the static ACL feature set in
  [Cargo.toml](../src-tauri/Cargo.toml) until a replacement is validated. Keep
  `@tauri-apps/api` and the `tauri` crate on the same minor version; the Tauri
  CLI enforces it and `pnpm check:tauri` fails CI first.

Cargo also retains upstream constraints on the TOML dependency family from
`proc-macro-crate`. Updating it requires upstream changes.

## November 6, 2026 refresh

The [refresh commit](https://github.com/frangonf/shitty/commit/9ff681ca0313c0b9628204c5768e2453d45d884b)
records the exact dependency and toolchain changes, including russh fixes for
GHSA-736f-c93q-9fwx and GHSA-9264-jvgf-6w2f.

- Scoped mbx export receipts to each CI run/job attempt. Reusing the `ci` group on
  a persistent runner included old failed exports whose cache objects had been
  evicted, failing the cache export after all Rust checks passed.
- Checked the remaining direct packages, tool releases, GitHub Actions and Android
  SDK/NDK pins. Keep the exact compile platform requested by Tauri installed.

Validation covers the native Linux quality gates, frozen installs, npm audits,
Dagger SDK generation/typechecking/function discovery, and an ARM64 Android debug
APK build. Android device/AVD journeys and the full Dagger containerized checks
were not run. The generated Android project still emits upstream Gradle/AGP
compatibility deprecation warnings; no warning suppressions were added.

## November 24, 2026 refresh

- Updated frontend, Rust, and CI dependencies and refreshed their lockfiles.
- The latest Oxlint passes with the existing React rules enabled.
- The russh update pulls in the stable RSA release that fixes the timing
  side channel. [RUSTSEC-2023-0071](https://rustsec.org/advisories/RUSTSEC-2023-0071.html)
- Both npm lockfiles audit clean. RustSec reports the three upstream warnings
  below.
- The native workflow stored the mbx archive in the runner's job-local directory,
  recorded export failures and uploaded only complete archives.
- The Git-pinned Ghostty Rust binding builds the stable VT release with the
  scrollback memory-safety fix. Revisit the Git pin when the binding publishes
  a release with the same native fix. [GHSA-w9q4-5jvv-mcv4](https://github.com/ghostty-org/ghostty/security/advisories/GHSA-w9q4-5jvv-mcv4)

## December 8, 2026 refresh

- The npm Dependabot group moved `@tauri-apps/api` to 2.13.0 while the `tauri`
  crate stayed at 2.12.7, and the Tauri CLI refused to run `tauri dev`, `build`
  and `android build` until [#41](https://github.com/frangonf/shitty/pull/41)
  aligned the crate. That update also pulled the `wry` 0.58, `tao` 0.38 and
  GTK/WebKitGTK binding versions Tauri 2.13 requires, and dropped
  `generic-array` and `proc-macro-error` from the lockfile.
- Dependabot now leaves Tauri minor and major versions to one coordinated manual
  update, and `pnpm check:tauri` guards the CLI's rule in CI. CI never invokes
  the Tauri CLI, so `cargo` checks alone could not catch the mismatch.

## January 1, 2027 refresh

- Updated NetBird, Rust crates, frontend packages, tool pins, the Dagger module
  and the CI images. `russh` 0.67 marks its client and server settings as
  non-exhaustive, so start from the default and set fields.
- Built the bridge with `pion/stun` 3.1.5 on NetBird 0.85.2 and 0.86.1. Both fail
  on the `pion/transport` 4 types, so the bridge now builds with a patched 3.1.0.

## Remaining upstream Rust advisories

| Dependency | Finding                                                                                                                                 | Constraint and revisit trigger                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `glib`     | [RUSTSEC-2024-0429](https://rustsec.org/advisories/RUSTSEC-2024-0429.html), also GHSA-wrw7-89jp-8q8g. Unsound string-variant iteration. | Tauri's Linux GTK3 stack requires the affected GLib line. Revisit on a compatible backport or upstream GTK migration. |
| `chrono`   | [RUSTSEC-2026-0543](https://rustsec.org/advisories/RUSTSEC-2026-0543.html). Unmaintained.                                               | A transitive dependency of `russh-util` in the cross-platform lockfile. Revisit when upstream migrates.               |

Keep the advisories visible until upstream provides compatible fixes or changes
its dependency requirements.
