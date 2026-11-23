# SSH keys

This document describes the implemented import and per-key storage behavior.
The approved next slice, [Saved servers and key management](server-key-management.md),
plans key generation, public-key management/install and saved server profiles
with one vault unlock and opt-in password/passphrase storage. Those features
and the changed unlock policy are not implemented yet.

## Import and connect

In the connection form, choose **Private key**, then **Import private-key file**
or paste the key. Import accepts OpenSSH/PEM private-key envelopes up to 1 MiB;
Rust parses the actual key before saving or SSH authentication. Public keys are
not connection credentials. Prefer Ed25519; the existing RSA dependency caveat
is recorded in [dependency maintenance](dependency-maintenance.md).

For an encrypted key, enter its passphrase. Import alone does not save anything
in shitty. The original file remains where you selected it; the app neither
moves nor deletes it. Password, imported-key and passphrase form fields are
cleared after a connection attempt is handed off or rejected.

## Save on Android

Saving requires **Android 11/API 30 or later and a secure screen lock**. Other
platforms and older Android versions retain runtime-only import/paste, with no
plaintext or browser-storage fallback.

1. Import or paste a key and enter its passphrase if encrypted.
2. Give it a name and select **Save key on this device**.
3. Authenticate using a strong biometric or the device PIN, pattern or password.
4. On future connections, select the named key. Enter its SSH passphrase again
   if needed, then connect. The first connection that uses the key after
   opening shitty asks for device authentication; later connections in the
   same app run reuse it.

Saving does not connect and always requires device authentication. Using a
key requires it **once per key per app run**: after the server's host key is
accepted, the system prompt names the key and the destination (`user@host`).
The unlocked key stays in memory until shitty is closed (its activity is
destroyed or the OS kills the process) or the key is deleted; it is then
zeroed. SSH-key passphrases are **never saved**; device authentication does
not replace an encrypted key's passphrase. Names and SHA-256 public-key
fingerprints are visible without authentication.

**Delete saved key** asks for confirmation, then removes the wrapping key and
ciphertext. Deletion does not require decryption, so keys can still be removed
after invalidation. Removing a device screen lock, clearing app data or
uninstalling can make saved keys unrecoverable. Keep your original key backed
up securely; re-import it if necessary. There is no export or cloud sync.

## Security boundary

- Rust validates the key, name and credential bounds. Only the original private
  key—not its passphrase or decrypted OpenSSH representation—goes to storage.
- Each record has its own non-exportable Android Keystore AES-256 key, with
  `setUserAuthenticationRequired(true)` and an auth-per-use duration of zero.
  Both strong biometrics and device credentials are allowed. Because device
  credentials are allowed, enrolling or removing a fingerprint does not
  invalidate saved keys; removing the screen lock does.
- The native prompt carries the exact `CryptoObject` for that operation. No
  success boolean or Keystore validity window can bypass Keystore
  authorization (OWASP MASVS-AUTH-2 event-bound authentication).
- The app-run cache is deliberate and lives in the native plugin instance, not
  in Keystore: it never outlives the activity, never persists to disk and is
  never readable by React. Rust requests an unlock only after host-key
  verification, so an unreachable or rejected server never triggers a prompt.
- AES-GCM authenticates ciphertext and the record ID, name and fingerprint.
  Only ciphertext and public metadata are written atomically to the app's
  private `noBackupFilesDir`. Android app backup and device transfer remain
  disabled. There are at most 20 saved records, with bounded keys and names.
- React receives saved-key metadata and submits an opaque ID. There is no
  frontend read/export command; the `ssh-key-store` plugin rejects every
  webview invocation even if a capability were to grant it. Only Rust's connection path asks native code to
  unlock a key; cancellation fails closed before a network session starts.
- Native errors never log exception objects or credential payloads. Rust-owned
  credential buffers and native temporary byte arrays are cleared where
  practical. JS/JVM strings and IPC serialization copies cannot be guaranteed
  to be immediately erased from process memory.
- This protects stored files and requires user presence for first use in each
  app run. It does not protect against a compromised app process after
  authorization or a rooted OS, nor against someone using an unlocked phone
  while shitty is still open.

The native implementation lives in `src-tauri/android/`, still within the
single frontend/single Rust crate layout. `scripts/run-android.ts` copies these
checked-in sources into Tauri's ignored generated Android project on every
Android command. Use the mise tasks rather than building that generated project
without configuration. The instrumentation host activity exists only in debug
builds; it avoids starting a second Rust/WebView event loop during native tests.

## Verification

- Installed-app Maestro: key-form navigation and passphrase entry with Gboard
  on the pinned Pixel AVD (`.maestro/flows/key-form.yaml`).
- React: import, invalid/oversized files, pending reads, saved-ID connections,
  explicit save/delete, cancellation, field clearing and existing test defaults.
- Rust: encrypted-key validation, bounded inputs, secret-free storage payload,
  unsupported platforms and fail-closed saved-key resolution.
- Android instrumentation: auth-per-use key policy, unauthenticated operations,
  prompt cancellation, corrupt-record deletion and a real PIN-authenticated
  save/reopen/unlock round trip, prompt-free reuse within one app run, cache
  clearing on close and authenticated metadata-tampering rejection
  on the pinned Pixel 9/API 36 AVD.

Run repository checks with `mise run verify`. Run native checks with
`mise run test:android:keys`. For the full authentication test, configure a
**disposable emulator's** screen-lock PIN first and set `SHITTY_KEY_TEST_PIN`
to that test PIN. The task never changes a screen lock. Without this argument,
the PIN round-trip test is explicitly skipped. Do not supply a real device PIN.

Physical Motorola/Gboard file-picker interaction, fingerprint authentication,
lock invalidation and an actual saved-key SSH connection still need acceptance
on the phone. Automated native tests use synthetic key text; Rust tests validate
a generated, public test-only encrypted Ed25519 fixture.
