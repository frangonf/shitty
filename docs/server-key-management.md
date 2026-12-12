# Saved servers and key management

**Status:** Saved servers, saved credentials and key migration implemented.
The open stack adds Ed25519 generation and confirmed installation with a
separate login check. Profile switching stays manual. Device proof is pending.
See the [current user flow](ssh-keys.md).

This is the single plan for saved servers, key generation and their connection
UX. It brings this small slice forward from the later transport milestone.
It does not replace the [ShittyUI plan](shitty-ui-conversation.md) or defer its
remaining Motorola/Gboard acceptance.

## Goal

Open shitty, unlock with a strong biometric or the device PIN, pattern or
password, see your saved servers, and tap one to connect.

Use the existing SSH client and Android storage boundary. Do not build a new
connection stack, password manager framework or hardware SSH signer.

## Before Saved servers

[SSH keys](ssh-keys.md) described the initial import-only shipped behavior from PR #20 (later updated for Saved servers and Server bookmarks):

- Import or paste a private key; optionally save it on Android 11+.
- Each saved key has its own device-authenticated Keystore wrapping key.
- Unlock each key on first use after host-key verification; reuse it until the
  activity is destroyed, the process dies or that key is deleted.
- Passwords and SSH-key passphrases are not saved. There are no saved servers,
  key generation, public-key display, rename or remote key installation yet.

The design below covers Saved servers and the remaining key-management work.

## Product decisions

### One vault, one unlock

Use one device-local vault for server profiles, private keys, optional saved
passwords and optional saved key passphrases. Keep server names, addresses and
usernames encrypted too; show the list only after unlock.

On startup, show **Unlock saved servers** and start the system prompt once
when a vault exists and the activity is ready. Cancellation leaves a stable
locked screen with **Unlock** and **Quick connect**, not a prompt loop. An
empty installation opens the existing connection form with **Add server**,
**Server bookmarks**, and **Keys** entry points; do not ask for authentication just to open an empty app.

A successful unlock authorizes access to the whole vault for this app run, not
one key or one destination. The prompt must say **Unlock saved servers**, not
pretend to authorize a particular SSH connection. Do not reuse a Keystore
N-second authorization window or an authentication-success boolean.

Keep the vault unlocked across normal app switching and disconnects. Native unlock material clears on **Lock** (**Lock saved servers** in the spec), screen lock, activity
destruction or process death. Detect screen lock through Android lifecycle and
lock-state handling, and recheck lock state before secret use. Test task removal
and reopening rather than assuming every swipe-away produces a callback.
Pending operations must not restore an unlocked state after locking.

Locking hides the server/key list and clears its React state. It prevents new
credential use; it does not disconnect an already authenticated SSH session or
hide its terminal. This is a credential vault, not an app-wide screen lock.

### Saved servers

A profile contains an opaque ID, display name, host, port, username and one of:

- a reference to a saved private key;
- an explicitly saved password;
- **Ask each time**, with the chosen password or private-key method.

Keep passwords separate per profile; keys can be shared by several profiles.
Offer add, edit, rename and confirmed delete. Server deletion does not delete a
shared key. Refuse key deletion while profiles reference it and name the
profiles that must be edited or deleted first. Do not silently change their
authentication method.

**Save password on this device** is off by default. For encrypted imported
keys, **Remember passphrase on this device** is a separate, explicit opt-in;
otherwise keep asking for the passphrase. Changing either saved secret is a
write-only operation: show **Saved** and **Replace/Forget**, never return the
old secret to a form. Forgetting a password changes the profile to **Ask each
time**. Failed connections never silently overwrite credentials.

### Simple key management

- Generate **Ed25519 only**, in Rust with the existing SSH key dependency and
  OS randomness. Verify its locked-version API and enabled features before
  implementation; add no dependency unless the existing one is insufficient.
- Ask for a name, save through the native vault, then show the public OpenSSH
  line and SHA-256 fingerprint. Never send the generated private key to React.
- Generated keys have no extra SSH passphrase in this first version. The vault
  protects them at rest. Continue supporting encrypted imported keys.
- List, rename, delete and show/copy/share public keys. Include the public line
  in authenticated vault data; derive it from the parsed key, not user input.
- No private-key export, backup or sync. A Rust-generated SSH key exists in
  native memory during use: it is **not** a hardware-bound SSH signing key.

Warn before generation: losing this installation or its Keystore keys means
losing the credential. Keep another way into the server. Deleting a local key
does not revoke its public key on any server.

### Install a public key on a server

After an explicitly initiated password connection to a verified server, offer
**Install public key** with the selected key, fingerprint, username and host.
Require confirmation before changing the remote account.

Use a separate SSH exec channel managed by Rust, not text injected into the
interactive terminal. Support a normal POSIX remote account and
`~/.ssh/authorized_keys` first. Validate and safely quote the public key; keep
existing entries, avoid duplicates, preserve safe permissions and refuse unsafe
paths. Report remote failures without treating them as success. Do not add
sudo, server-wide SSH configuration changes or a provisioning framework.

Keep password access and the existing session until a separate key-authenticated
connection succeeds. Only then offer to switch the profile to that key and
forget the saved password. A successful file write alone does not prove that
the server accepts the key. Public-key copy remains available for manual setup.

## Connection UX

The disconnected home screen presents **Saved servers** with **Add server**,
**Server bookmarks**, **Quick connect**, **Lock** (and **Credential saved.
Forget credential** when editing a saved secret), plus **Keys**
actions. Keep a plain list, not folders,
tags, favorites or a dashboard. Each row shows name, `user@host:port` and its
authentication method. Tapping the row connects; a separate accessible control
opens edit/delete. Keep terminal presentation and Gboard behavior unchanged.

A connection follows this order:

1. Select the server ID; Rust resolves its validated destination.
2. Connect and verify the host key with the existing trust store.
3. After acceptance, resolve the saved credential natively and authenticate.
4. Enter the existing terminal/ShittyUI workspace.

The startup vault prompt deliberately precedes server verification: it unlocks
the local list, not permission to send secrets to a server. No password, private
key or signature goes to an unverified host. Never trust or replace a host key
just because a profile was saved or unlocked. Editing a destination does not
transfer trust from its old host/port.

For an unlocked vault, a previously trusted server and a complete saved
credential, connection takes one tap with no extra device prompt. A new or
changed host key, an unsaved password/passphrase, rejected credentials or an
unreachable server still needs the appropriate prompt or error. Avoid duplicate
connects while one attempt is pending. Disconnect returns to the server list.

Quick connect retains today's unsaved password and imported/pasted-key paths.
Unsupported platforms retain that path, with no browser/localStorage or
plaintext fallback for saved credentials.

## Small native design

Keep the single Rust crate and React frontend. Extend `src-tauri/src/key_store.rs`
and `src-tauri/android/` rather than introducing a generic storage service.

Use one bounded, versioned encrypted vault file in private no-backup storage:

- A random AES-256 data key encrypts the full payload with AES-GCM. Use a fresh
  nonce on every write and authenticate format/version context.
- An Android Keystore AES-256 key wraps the data key. Creation and later unwrap
  use an auth-per-use `BiometricPrompt.CryptoObject` operation, allowing strong
  biometrics or device credentials on Android 11+.
- Only the data key is cached for the unlocked run, in native code. Read and
  decrypt the bounded payload as needed; do not create another persistent
  plaintext cache. Serialize mutations and atomically replace the encrypted
  file. A failed write leaves the previous vault readable.
- Reuse existing key/name bounds and the 20-key limit; add explicit server,
  password and total-file bounds before implementing deserialization.

This envelope design permits several records to be used or saved after one
real cryptographic unlock. New writes within the unlocked run do not prompt
again. That deliberately replaces today's **save always prompts** and **unlock
once per key** policy. Do not claim each later SSH login is event-bound to a
new biometric operation.

React receives only vault status, unlocked profile/key metadata, public keys
and opaque IDs. Passwords/passphrases entered for saving are write-only and
cleared after handoff. Connect-by-profile resolves credentials behind the native
boundary after host verification; no frontend credential-read/export command.
Keep the plugin's blanket rejection of webview invocations and narrow Rust IPC.

Use best-effort zeroization of native buffers and temporary plaintext; account
for unavoidable JVM strings, serialization copies and Rust SSH session copies.
Lock cancels pending unlock/save/use requests and discards late results. Never
log secrets, credential payloads or raw native exceptions.

Keystore wrapping keys are non-exportable. Hardware backing depends on the
device; do not promise StrongBox or secure hardware without checking it. This
protects stored files, not a compromised/rooted OS or app process after unlock.
Someone holding the unlocked phone while the vault is open can connect to any
saved server. Explain this at setup. Screen lock reduces this window; it cannot
revoke an established SSH session or guarantee erasure of every memory copy.

## Existing keys, failures and recovery

Do not discard PR #20 records or silently change their protection. Offer an
explicit move to the new vault. Each old key still needs its own authenticated
decryption; then Rust derives its public key and verifies its fingerprint before
saving it under its existing ID. Do not save its passphrase without opt-in.

Keep the old record until the new encrypted write has been read back and
verified. Make migration resumable after cancellation, interruption or a failed
write. Retire old ciphertext/aliases and clear old caches only after a verified
move; never leave a legacy cache as an alternate unlock path. Allow users to
skip keys and migrate them later. Until migration, retain their existing unlock
policy instead of promising vault-wide reuse for them.

Malformed data, lost Keystore keys or screen-lock removal fail closed. Do not
replace an unreadable vault with an empty one. Offer a clearly destructive,
confirmed local reset that removes wrapping keys and ciphertext even when
unlock is impossible. Explain that app-data clearing, uninstall or device loss
can make every saved credential unrecoverable. Backup and device transfer stay
disabled. There is no recovery password or cloud service in this slice.

## Delivery order and acceptance

1. **Vault and migration.** Add envelope storage, real crypto unlock, lock
   lifecycle, bounded atomic updates and legacy migration. Test unauthenticated
   access, cancellation, metadata/ciphertext tampering, interrupted writes,
   invalidation/reset, screen lock, task removal and late callbacks. Preserve
   current import/connect behavior throughout.
2. **Servers and saved credentials.** Add native profile CRUD and
   connect-by-ID, then the locked/unlocked Servers UI, save/replace/forget flows
   and Quick connect. Test references, destination edits, field clearing, host
   trust ordering, pending attempts and secret-free IPC responses.
3. **Keys.** Add Rust generation, public-key metadata, rename/copy/share and
   profile selection. Test public/private match, fingerprint derivation,
   duplicate names/IDs, deletion references and no private-key return to React.
4. **Remote installation.** Add confirmed, idempotent public-key installation
   and independent login verification. Test duplicates, quoting, unsafe paths,
   remote failure and retaining password access until key login is proven.
5. **Installed-app proof.** Run `mise run verify` and native tests on the pinned
   disposable Pixel 9 AVD with a test PIN. Keep Maestro to one critical
   unlock/list/tap journey using text or accessibility IDs, no coordinates or
   fixed sleeps. On the Motorola, verify biometric/PIN prompts, one-tap password
   and key login, Gboard, screen lock, app switching, close/reopen and unchanged
   ShittyUI behavior. Record actual results rather than compile-only claims.

Update [SSH keys](ssh-keys.md) as each behavior ships. Completion means both
password and key profiles work after one vault unlock, private material never
returns to React, old saved keys survive migration, and new/changed host keys
still require explicit verification. Mark key-generation and remote-installation tasks complete only after implementation and device proof.

## Not in this slice

Hardware-bound SSH signers, RSA generation, private-key export/sync, agents,
mosh, automatic reconnect, persistent zmx sessions, multi-session tabs and
terminal history/session restoration remain deferred. Saving a server is not
saving or restoring its terminal session.

## Platform references

- [Android Keystore](https://developer.android.com/privacy-and-security/keystore)
  explains non-exportable keys, hardware-backing checks and per-operation versus
  time-window authorization.
- [BiometricPrompt.CryptoObject](https://developer.android.com/reference/android/hardware/biometrics/BiometricPrompt.CryptoObject)
  describes cryptographic operation-bound authentication.
- [Biometric authentication](https://developer.android.com/identity/sign-in/biometric-auth)
  documents the system authentication flow.

These APIs support the vault unlock mechanism. Keeping its data key in memory
for an app run is our explicit UX/security trade-off, not an Android guarantee
that the entire vault or each subsequent connection is hardware-isolated.
