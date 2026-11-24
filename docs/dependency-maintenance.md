# Dependency maintenance

Last reviewed: 2026-11-24.

Use `mise outdated --no-global --bump` for tools and `mise exec -- pnpm outdated -r`
for the frontend. Update exact pins with `pnpm update -r --latest --save-exact`
through mise. Keep the workspace's 24-hour release-age delay, strict peers,
build-script approvals and integrity checks enabled. Prefer
`pnpm audit -r --fix=update` to overrides when compatible releases resolve the
advisories. No npm overrides or advisory exclusions are currently needed.

The Dagger module is separate from the frontend workspace. Its generated SDK is
ignored; run `mise exec -- dagger develop -m ci` before typechecking it. Its
`ci/pnpm-lock.yaml` is committed. When updating it independently, apply the same
release-age and strict dependency settings as the frontend.

CI audits the frontend lockfile with `pnpm audit -r`. Rust advisories must also be
reviewed against `src-tauri/Cargo.lock`; a clean npm audit does not cover Rust.

The tool lockfile targets Linux/glibc and macOS. The pinned hk and mr-boxington
releases publish no macOS Intel builds. This refresh was validated on Linux and
the pinned Android emulator.

## Compatibility holds

- **Dagger module TypeScript:** The Dagger SDK uses the JavaScript compiler API
  for AST introspection. Keep the CI module on the compiler version supported
  by the SDK until it supports the frontend compiler.
- **Zig:** Use the version required by the Ghostty revision bundled by
  `libghostty-vt-sys`. Revisit when the binding updates its Zig requirement and
  validate native and Android builds together.
- **Java:** Use the latest Temurin security release in the Android Gradle
  toolchain's supported Java line. Revisit the Java major when the generated
  Android project requires it.
- **Android emulator API 36:** keep the supported Pixel 9 emulator and acceptance
  journeys on API 36. Tauri compiles against API 37 with build tools 37 and NDK 30;
  the minimum supported API remains 24. NDK 30 needs API-qualified C compiler
  targets when mbx wraps clang, so the target-specific `CFLAGS` in `mise.toml`
  match `bundle.android.minSdkVersion`. Revisit the emulator API with an explicit
  acceptance-target migration.
- **Tauri 2:** keep stable Tauri releases; Tauri 3 is prerelease. Preserve static ACL
  resolution (`default-features = false`) until the documented ACL integration is
  validated with a replacement.

Cargo also retains upstream constraints on `generic-array` 0.14.7 (exactly pinned
by `crypto-common`), the older TOML 0.8 dependency family (`proc-macro-crate` pins
`toml_datetime` 0.6.3). Updating these requires upstream changes.

## Previous refresh on November 6, 2026

- Updated Tailwind/Vite integration to 4.3.4, the React Vite plugin to 6.2.1,
  Vite to 8.3.6 and Vitest to 5.1.0, plus compatible transitive dependencies.
- Updated russh to 0.65.1, including upstream fixes for GHSA-736f-c93q-9fwx and
  GHSA-9264-jvgf-6w2f, and refreshed the Cargo lockfile.
- Updated pnpm to 12.18.0, hk to 2.11.1, mr-boxington to 1.29.2 and zizmor to
  1.32.0. GitHub Actions and Dagger use mise 2026.11.1; 2026.11.2 and 2026.11.3
  were less than 24 hours old at review time. The minimum supported mise version
  remains 2026.10.25 because the existing lockfile format is unchanged. Refreshed
  the digest pins for Dagger's Node and Rust container images.
- Scope mbx export receipts to each CI run/job attempt. Reusing the `ci` group on
  a persistent runner included old failed exports whose cache objects had been
  evicted, failing the cache export after all Rust checks passed.
- Checked the remaining direct packages, tool releases, GitHub Actions and Android
  SDK/NDK pins; no compatible update was needed. Android platform 37.1/37.2 does
  not replace Tauri's requested compile platform 37.0.

Validation covers the native Linux quality gates, frozen installs, npm audits,
Dagger SDK generation/typechecking/function discovery, and an ARM64 Android debug
APK build. Android device/AVD journeys and the full Dagger containerized checks
were not run. The generated Android project still emits upstream Gradle/AGP
compatibility deprecation warnings; no warning suppressions were added.

## November 24, 2026 refresh

- Refreshed the frontend, Rust and CI lockfiles. The current Oxlint release
  passes with the existing React rules enabled.
- The russh update resolves RSA to the patched stable release identified by
  [RUSTSEC-2023-0071](https://rustsec.org/advisories/RUSTSEC-2023-0071.html).
- Both npm lockfiles audit clean. RustSec reports the three upstream warnings
  below.

## Remaining upstream Rust advisories

RustSec still reports the dependencies below.

| Dependency               | Finding                                                                                                                                | Constraint and revisit trigger                                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `glib` 0.18.5            | [RUSTSEC-2024-0429](https://rustsec.org/advisories/RUSTSEC-2024-0429.html), also GHSA-wrw7-89jp-8q8g: unsound string-variant iteration | Tauri's Linux GTK3 stack requires GLib 0.18. Revisit when Tauri migrates its GTK stack or a compatible backport becomes available. |
| `chrono` 0.4.45          | [RUSTSEC-2026-0543](https://rustsec.org/advisories/RUSTSEC-2026-0543.html): unmaintained                                               | A transitive dependency of `russh-util` in the cross-platform lockfile. Revisit when upstream migrates.                            |
| `proc-macro-error` 1.0.4 | [RUSTSEC-2024-0370](https://rustsec.org/advisories/RUSTSEC-2024-0370.html): unmaintained                                               | A maintenance warning for a build-time dependency of the GTK3 macro stack. Revisit when upstream changes its macro dependencies.   |

Keep the advisories visible until upstream provides compatible fixes or changes
its dependency requirements.
