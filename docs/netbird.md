# NetBird on Android

The Android app can join one NetBird network for SSH and Mosh. This is
experimental. It leaves the phone's VPN settings and other apps alone.

## Connect

1. In NetBird create a [one-off setup key](https://docs.netbird.io/manage/peers/register-machines-using-setup-keys).
   For a saved identity, **leave Ephemeral Peers off**. NetBird removes
   ephemeral peers after they spend time offline. For a temporary session
   you can enable that option.
2. Assign a group that can reach the target peer on its SSH port. For Mosh
   also allow UDP ports 60000–61000 on that peer and install
   [mosh-server](https://mosh.org/).
3. Open **NetBird · Join a network**. Check the management URL before
   entering the key. The default is NetBird Cloud. For self-hosting enter
   your HTTPS origin, including a port if needed. The server and relay
   need certificates trusted by the embedded client.
4. To keep this identity across app restarts, select **Remember this
   device**. Enter the key and tap **Join NetBird**. Approve the device
   prompt to save the identity. Cancelling the prompt leaves you connected
   for this app run. You can retry saving from the NetBird panel.
5. The app enrolls as `shitty-android`. If your network requires approval,
   approve this peer. In quick login, a saved server or a bookmark, choose
   **Use NetBird**. Select a peer from the list or enter its overlay IPv4.
   Larger lists let you search by name or IP. Tap **Refresh** to pick up
   changes to your network. Discovery only lists peers the client can identify.
6. Enter the normal SSH port, username and login method. For Mosh first
   enable **Mosh roaming** under **Session**. Check the SSH fingerprint as
   usual. Selecting a peer fills the IP address. If that address changes,
   edit the saved host and check its fingerprint again.

**Joined** means the app started the client. A peer can still be offline,
outside your policy or waiting for the network map. If startup fails, check
the management URL, setup key, approval and relay availability. A failed
enrollment may have consumed the key.

## Reconnect or forget

On Android 11 or later with a secure screen lock, Shitty can remember one
peer identity. After restarting the app, open **NetBird · Reconnect** and
select **Unlock and reconnect**. Authenticate with your device. This
restores the network identity. Start SSH or Mosh sessions separately.

**Leave NetBird** disconnects all overlay sessions. Direct sessions and
a saved identity remain intact. Unsaved identities are discarded on leave
or process exit. To switch networks or replace an invalidated enrollment,
disconnect first and choose **Forget this device → Delete saved identity**.
This removes the local encrypted record and its wrapping key. An
administrator can remove the peer from management. A revoked or expired
identity requires fresh enrollment.

## Implementation and limits

[Chuchu's tailnet manager](https://github.com/jossephus/chuchu/blob/fbdd600a35cea3b39790b160c7d47c6046d21226/zig-src/tailnet/src/node.rs)
provided the reference for an app-owned client and a private stream per SSH
connection. Shitty uses the [NetBird embed SDK](https://pkg.go.dev/github.com/netbirdio/netbird/client/embed)
with a userspace network stack and in-memory configuration. Go owns
enrollment and the overlay. Rust owns SSH authentication, known hosts,
Mosh, and terminal state. React only issues Tauri commands.

- The Android SDK's [default embedded interface discovery](https://github.com/netbirdio/netbird/blob/27ae3fa4dd0a6de7e9ace81dffa3b87d6de74c31/client/internal/connect_android_default.go)
  relies on relays. Expect additional latency. This build has no SSO,
  exit nodes or subnet routing. It disables inbound peer services and
  client routes.
- Peer discovery reads SDK status and checks each IPv4 against the current
  identity map. The WebView gets only display names, addresses and link
  states. Idle peers can establish a link when used. SSH policy and host
  verification still apply.
- The host field stores `netbird://100.99.0.2` for a routed example. This
  separates direct and overlay fingerprints and preserves the route through
  the Android vault. A failed overlay dial never retries on the system
  network. Use a plain host when connecting through an existing phone VPN.
- SSH uses a private socket pair. Public-key installation rechecks the
  original peer and fingerprint. Mosh learns the UDP port from that
  authenticated SSH session. Its encrypted datagrams pass through a
  session-local loopback socket restricted to the active Mosh source port.
  A network generation binds both operations to the original enrollment.
- The setup key goes through the WebView and native process in memory. It
  is cleared from the field on submit. The SDK may retain it until disconnect.
  Saving stores only the management origin and enrolled WireGuard private
  key in a versioned AES-GCM record under Android's no-backup directory.
  A separate [Android Keystore](https://developer.android.com/privacy-and-security/keystore)
  wrapping key requires device authentication for each save and unlock.
  Decryption returns directly to native code. SSH key listing, server vault
  migration and the WebView have no access to the saved secret.

## Development

Run `mise install` and the normal Android setup. ARM64 and x86_64 builds
compile the Go library through the NDK and package it with the NetBird
license. Desktop builds skip the native library. Go dependency checksums
are tracked in `netbird/go.sum`.

- `mise run test:netbird` checks origin and identity validation, peer labels,
  initial synchronization, peer selection, bidirectional transfer and cancellation.
- `mise run test:netbird:relay` on Linux requires stock `mosh-server`, a UTF-8
  locale and a C compiler. It starts isolated loopback management, signal
  and relay services with two real embedded peers. It stops and recreates
  the client with its enrolled identity, lists the other peer and exercises
  pinned key verification, host-key changes, SSH channels, Mosh startup,
  packet loss, Ghostty output, recovery and disconnect. It needs no account
  or installed NetBird client. The fixture certificate only applies to the
  test processes.

CI runs both and builds the ARM64 library. The connection test runs on Linux and
always uses the relay, so check direct connections and Android behavior on a phone.

- `mise run test:android:avd` covers the route switch and enrollment form.
  On a disposable secured emulator, `mise run test:android:keys` with
  `SHITTY_KEY_TEST_PIN` covers encrypted save, unlock, separation from SSH
  and deletion. See the [roadmap](roadmap.md#embedded-netbird-on-android-experimental)
  for physical acceptance.
