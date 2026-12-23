# SSH keys

## Saved servers on Android

Use **Add server** to save a name, host, port and username with password or
private-key authentication. Passwords and key passphrases are saved only when
you opt in. **Quick connect** opens the same form for an unsaved login.

**Server bookmarks** save a name, host, port, and username in local app
storage on desktop and Android Tauri builds without requiring an Android
screen lock. Opening a bookmark fills in **Quick connect**, where you supply
the SSH password or private key for that connection.

With a saved-servers vault, the app asks Android to unlock it once on startup.
Use a strong biometric or the device PIN, pattern or password. Once the vault
is open, tap a trusted server with saved credentials to connect. A new or
changed server fingerprint still needs your approval.

Saving a profile with a previously saved private key moves that key into the
vault. Android asks you to unlock the old record, and you enter its SSH
passphrase if encrypted. The app keeps the key ID and checks the encrypted
copy before removing the old record. Multiple profiles can use the same key.
Changes to a server address or username require you to choose whether to save
credentials for that destination.

After the device screen turns off or you select **Lock**, the app hides the
saved list and clears the unlock from memory. Existing SSH sessions keep
running. A locally reset vault loses the profiles and keys stored in it.
See the [saved servers and key management plan](server-key-management.md).

## Import and connect

In the connection form, choose **Private key**, then **Import private-key file**
or paste the key. Import accepts OpenSSH/PEM private-key envelopes up to 1 MiB;
Rust parses the actual key before saving or SSH authentication. Public keys are
not connection credentials. Prefer Ed25519 (`RUSTSEC-2023-0071` on `rsa` is resolved in `Cargo.lock`; see [dependency maintenance](dependency-maintenance.md)).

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
3. Authenticate using a strong biometric or the device PIN, pattern or password
   if the saved-servers vault is locked or has not been set up.
4. On future connections, select the named key. Enter its SSH passphrase again
   if needed, then connect. The first connection that uses the key after
   opening shitty asks for device authentication; later connections in the
   same app run reuse it.

Keys saved directly into the unlocked vault share its authorization. Keys
still in the older per-key store ask for device authentication on first use
after the server's host key is accepted. The prompt names the key and the
destination (`user@host`). Their unlocked cache clears on device screen-off,
explicit vault lock, activity destruction or deletion. Names and SHA-256
fingerprints from the older store remain visible before authentication. The
Quick connect form takes passphrases for that connection only.

**Delete saved key** asks for confirmation, then removes the wrapping key and
ciphertext. Deletion does not require decryption, so keys can still be removed
after invalidation. Removing a device screen lock, clearing app data or
uninstalling can make saved keys unrecoverable. Keep your original key backed
up securely; re-import it if necessary. There is no export or cloud sync.

## Security boundary

- Rust validates the key, name and credential bounds. Only the original private
  key—not its passphrase or decrypted OpenSSH representation—goes to storage.
- The saved-servers vault uses an Android Keystore key to wrap a data key.
  Its bounded, authenticated encrypted file holds both metadata and
  credentials. The data key stays in native memory while unlocked.
- Each legacy key has its own non-exportable Android Keystore AES-256 key, with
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
- In the legacy store, AES-GCM authenticates ciphertext and the record ID, name and fingerprint.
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
  on the pinned Pixel 9 AVD.

Run repository checks with `mise run verify`. Run native checks with
`mise run test:android:keys`. For the full authentication test, configure a
**disposable emulator's** screen-lock PIN first and set `SHITTY_KEY_TEST_PIN`
to that test PIN. The task never changes a screen lock. Without this argument,
the PIN round-trip test is explicitly skipped. Do not supply a real device PIN.

Physical Motorola/Gboard file-picker interaction, fingerprint authentication,
lock invalidation and an actual saved-key SSH connection still need acceptance
on the phone. Automated native tests use synthetic key text; Rust tests validate
a generated, public test-only encrypted Ed25519 fixture.

## Device-generated keys

Open **Keys** and unlock the Android vault. Choose a unique name and
algorithm, then tap **Generate**. Rust generates a fresh key using an
OS-seeded cryptographic generator and sends the private key directly to
native storage. This is a software SSH key protected by the
vault. There is no export, sync or additional passphrase. Keep another way
into the server before deleting the installation or its vault.

| Choice              | SSH identifier        | Use                                     |
| ------------------- | --------------------- | --------------------------------------- |
| Ed25519             | `ssh-ed25519`         | Default for broad compatibility         |
| ECDSA P-384         | `ecdsa-sha2-nistp384` | Classical ECDSA on the NIST P-384 curve |
| ML-DSA-44 + Ed25519 | `ssh-mldsa44-ed25519` | Experimental post-quantum composite     |
| ML-DSA-87 + P-384   | `ssh-mldsa87-p384`    | Experimental post-quantum composite     |

[NIST IR 8547](https://csrc.nist.gov/pubs/ir/8547/final) describes the transition
from classical signatures to quantum-resistant algorithms.
[FIPS 204](https://csrc.nist.gov/pubs/fips/204/final) standardizes ML-DSA.
P-384 is a classical curve in [SP 800-186](https://csrc.nist.gov/pubs/sp/800/186/final).
The earlier DSA algorithm is restricted to verification of existing signatures
under [FIPS 186-5](https://csrc.nist.gov/news/2023/nist-releases-fips-186-5-and-sp-800-186).

The [SSH composite draft](https://datatracker.ietf.org/doc/draft-ietf-sshm-composite-sigs/)
pairs ML-DSA with a classical signature. Both signatures must verify.
Check that the server permits the exact identifier before installing.
[OpenSSH release notes](https://www.openssh.org/releasenotes.html) describe
experimental opt-in support for the Ed25519 composite. The separate
[standalone ML-DSA draft](https://datatracker.ietf.org/doc/draft-sfluhrer-ssh-mldsa/)
uses different keys. This selector does not offer standalone ML-DSA.
Selecting a key never substitutes a classical key after rejection.
[Transport key exchange](https://www.openssh.org/pq.html) is negotiated
independently. No FIPS module validation is claimed.

Use **Copy public key** or **Share** to transfer the public OpenSSH line.
Older imports can lack this metadata. A key referenced by a saved server
must be removed from that profile before deletion. Local deletion does not
revoke remote access. Physical acceptance remains pending.

## Installing from a password connection

On Android, unlock Saved servers, connect with a password, then choose
**Settings → Install public key**. Check the user, host and fingerprint.
Confirming sends the public line on a separate SSH channel. The server
needs a POSIX-compatible login shell, standard Unix utilities and a writable
home. This updates the owner's permissions on `.ssh` and `authorized_keys`
to 700 and 600. Installation refuses symlinks, shared files and foreign owners.
It preserves prior entries and skips keys already present with restrictions.

A second SSH connection checks the same host key and attempts key login.
A failure can leave a public key installed. Review the server before retrying.
No profile changes automatically. Once verified, edit the saved profile to
select the key. Keep independent recovery access.
