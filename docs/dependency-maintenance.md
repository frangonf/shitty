# Dependency maintenance

Last reviewed: 2026-11-06.

Find tool pins in [mise.toml](../mise.toml) and [mise.lock](../mise.lock), Node
dependencies in the [workspace lockfile](../pnpm-lock.yaml) and Rust dependencies
in [Cargo.lock](../src-tauri/Cargo.lock).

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

- **Oxlint.** The [frontend pin](../package.json) avoids a `react/immutability`
  regression affecting callback-local mutation in `TerminalView`,
  `ConversationFeed` and `App`. Keep the rule enabled and preserve effect-local
  cancellation. Revisit the pin when that code passes with the candidate release.
- **Dagger TypeScript.** The Dagger SDK calls `SyntaxKind` and AST helpers at
  runtime. Using the frontend's TypeScript in the Dagger module passed typechecks
  and crashed on function execution. Keep the separate [module pin](../ci/package.json)
  until the SDK supports the frontend compiler at runtime.
- **Zig and Java.** Use the pins in [mise.toml](../mise.toml). Ghostty requires
  the Zig release selected by its binding. Validate native and Android builds
  when updating it. Keep Temurin on the line supported by the generated Android
  Gradle project and take security updates on that line.
- **Android SDK and NDK.** Use the emulator image and build SDK installed by
  [mise.toml](../mise.toml). The NDK requires API-qualified C compiler targets
  when mbx wraps clang. Keep `CFLAGS` aligned with `bundle.android.minSdkVersion`
  in [tauri.conf.json](../src-tauri/tauri.conf.json). Migrate the emulator image
  together with the acceptance journeys.
- **Tauri.** Use stable releases and preserve the static ACL feature set in
  [Cargo.toml](../src-tauri/Cargo.toml) until a replacement is validated.

Cargo also retains upstream constraints on `generic-array` from `crypto-common`,
the TOML dependency family from `proc-macro-crate`, and the RSA/PKCS#1 prereleases
required by russh. Let upstream changes advance those entries in the lockfile.

## November 2026 refresh

The [refresh commit](https://github.com/frangonf/shitty/commit/9ff681ca0313c0b9628204c5768e2453d45d884b)
records the exact dependency and toolchain changes, including russh fixes for
GHSA-736f-c93q-9fwx and GHSA-9264-jvgf-6w2f.

- Scope mbx export receipts to each CI run/job attempt. Reusing the `ci` group on
  a persistent runner included old failed exports whose cache objects had been
  evicted, failing the cache export after all Rust checks passed.
- Checked the remaining direct packages, tool releases, GitHub Actions and Android
  SDK/NDK pins. Keep the exact compile platform requested by Tauri installed.

Validation covers the native Linux quality gates, frozen installs, npm audits,
Dagger SDK generation/typechecking/function discovery, and an ARM64 Android debug
APK build. Android device/AVD journeys and the full Dagger containerized checks
were not run. The generated Android project still emits upstream Gradle/AGP
compatibility deprecation warnings; no warning suppressions were added.

`cargo-audit` still reports the RSA vulnerability and GLib/proc-macro-error
warnings below. Both npm lockfiles audit clean.

## Remaining upstream Rust advisories

These are unresolved findings, not ignored audit entries. Dependency upgrades
alone do not make the Rust graph security-clean.

| Dependency         | Finding                                                                                                                                 | Constraint and revisit trigger                                                                                        |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `glib`             | [RUSTSEC-2024-0429](https://rustsec.org/advisories/RUSTSEC-2024-0429.html), also GHSA-wrw7-89jp-8q8g. Unsound string-variant iteration. | Tauri's Linux GTK3 stack requires the affected GLib line. Revisit on a compatible backport or upstream GTK migration. |
| `rsa`              | [RUSTSEC-2023-0071](https://rustsec.org/advisories/RUSTSEC-2023-0071.html). Timing side channel.                                        | russh pins the affected prerelease. Prefer Ed25519 keys and revisit when russh adopts a fixed implementation.         |
| `proc-macro-error` | [RUSTSEC-2024-0370](https://rustsec.org/advisories/RUSTSEC-2024-0370.html). Unmaintained.                                               | A build-time dependency of the GTK3 macro stack. Revisit with an upstream macro-stack migration.                      |

Do not force incompatible versions or silence these advisories to obtain a clean
report. Preserve RSA authentication for existing keys and the GLib line required
by GTK3. Keep the findings visible until a compatible fix is available or those
requirements change.
