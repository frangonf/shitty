# Dependency maintenance

Last reviewed: 2026-11-06.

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

The tool lockfile targets Linux/glibc and macOS. The latest hk and mr-boxington
releases have no macOS Intel lock entries, and Temurin's selected release could
not be resolved for Windows. Those hosts need a separate toolchain compatibility
review; validation for this update covers Linux and the ARM64 Android build.

## Compatibility holds

- **Oxlint 1.90.0:** 1.91.0 reports `react/immutability` errors for callback-local
  mutation in `TerminalView`, `ConversationFeed` and `App`. In particular, the
  effect-local cleanup flag follows React's documented async-effect pattern;
  replacing it with shared component state could change cancellation semantics.
  The same source passes 1.90.0 with no warnings. Revisit when the compiler-rule
  regression is fixed; keep the rule enabled and the existing lifecycle code.
- **Dagger module TypeScript 6.0.3:** Dagger 0.21.11 uses the JavaScript compiler
  API (`SyntaxKind` and AST helpers), which TypeScript 7 no longer exposes. The
  module typechecks with 7 but crashes when a Dagger function runs. Keep only
  `ci/package.json` on 6; the frontend uses 7. Revisit when the Dagger SDK supports
  TypeScript 7 at runtime.
- **Zig 0.15.2:** the Ghostty revision built by `libghostty-vt-sys` 0.2.2 explicitly
  rejects Zig 0.17.0. Revisit when the Ghostty binding updates its required Zig
  version; validate native and Android builds together.
- **Java 17:** use the latest Temurin 17 security release for the Android Gradle
  toolchain. Revisit the Java major when the generated Android project requires it.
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
`toml_datetime` 0.6.3), and the RSA/PKCS#1 prereleases required by russh. A full
`cargo update` cannot advance these without upstream changes; do not override
their constraints.

## November 2026 refresh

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

`cargo-audit` 0.22.2 still reports the RSA vulnerability and GLib/proc-macro-error
warnings below. Both npm lockfiles audit clean.

## Remaining upstream Rust advisories

These are unresolved findings, not ignored audit entries. Dependency upgrades
alone do not make the Rust graph security-clean.

| Dependency               | Finding                                                                                                                                | Constraint and revisit trigger                                                                                                                                                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `glib` 0.18.5            | [RUSTSEC-2024-0429](https://rustsec.org/advisories/RUSTSEC-2024-0429.html), also GHSA-wrw7-89jp-8q8g: unsound string-variant iteration | Current Tauri's Linux GTK3 stack requires GLib 0.18; the published fix starts at 0.20 and cannot be substituted without an upstream GTK migration or reviewed backport. Revisit on a compatible backport or Tauri Linux-stack update.         |
| `rsa` 0.10.0-rc.18       | [RUSTSEC-2023-0071](https://rustsec.org/advisories/RUSTSEC-2023-0071.html): timing side channel                                        | Current russh pins this prerelease exactly, and the advisory has no patched version. RSA private-key authentication remains supported and must be treated as affected. Prefer Ed25519 keys; revisit when russh adopts a fixed implementation. |
| `proc-macro-error` 1.0.4 | [RUSTSEC-2024-0370](https://rustsec.org/advisories/RUSTSEC-2024-0370.html): unmaintained                                               | A build-time dependency of the GTK3 macro stack. Revisit with an upstream macro-stack migration; this is a maintenance notice, not a demonstrated runtime exploit.                                                                            |

Do not force incompatible versions or silence these advisories to obtain a clean
report. Removing RSA support would break existing private-key authentication;
substituting GLib 0.20 would break the GTK3 dependency graph. Both findings remain
visible until a compatible fix is available or those compatibility requirements
change.
