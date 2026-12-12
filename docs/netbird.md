# NetBird on Android

The Android app can join one NetBird network for SSH and Mosh. This is
experimental. It leaves the phone's VPN settings and other apps alone.

## Connect

1. In NetBird create a [one-off setup key with ephemeral peers enabled](https://docs.netbird.io/manage/peers/register-machines-using-setup-keys).
   Assign a group that can reach the target peer on its SSH port. For Mosh
   also allow UDP ports 60000–61000 on that peer and install
   [mosh-server](https://mosh.org/).
2. On Shitty's connection screen open **NetBird · Join a network**. Check
   the management URL before entering the key. The default is NetBird Cloud.
   For self-hosting enter your HTTPS origin, including a port if needed.
   The server and relay need certificates trusted by the embedded client.
3. Enter the setup key and tap **Join NetBird**. The app enrolls as
   `shitty-android`. If your network requires approval, approve this peer.
4. Choose **Use NetBird** on the quick login, server or bookmark form and
   enter the destination peer's **overlay IPv4**. Enter the normal SSH
   port, username and login method. For Mosh first enable **Mosh roaming**
   under **Session**. Check the SSH fingerprint as usual.

**Joined** means the app started the client. A peer can still be offline,
outside your policy or waiting for the network map. If startup fails, check
the management URL, setup key, approval and relay availability. A failed
enrollment may have consumed the key.

Open **NetBird → Leave NetBird** and confirm to disconnect all sessions
on that network. Direct sessions are independent. Leaving or losing the
app process discards the client identity. Rejoin with a fresh one-off key.
A saved server remembers its route, so trying to connect while signed out
fails locally. Leaving does not delete a peer from management. The ephemeral
peer setting controls automatic removal.

## Implementation and limits

[Chuchu's tailnet manager](https://github.com/jossephus/chuchu/blob/fbdd600a35cea3b39790b160c7d47c6046d21226/zig-src/tailnet/src/node.rs)
provided the reference for an app-owned client and a private stream per SSH
connection. Shitty uses the [NetBird embed SDK](https://pkg.go.dev/github.com/netbirdio/netbird/client/embed)
with a userspace network stack and in-memory configuration. Go owns
enrollment and the overlay. Rust owns SSH authentication, known hosts,
Mosh, and terminal state. React only issues Tauri commands.

- The Android SDK's [default embedded interface discovery](https://github.com/netbirdio/netbird/blob/27ae3fa4dd0a6de7e9ace81dffa3b87d6de74c31/client/internal/connect_android_default.go)
  relies on relays. Expect additional latency. This build has no peer
  directory, peer-name lookup, SSO, persistent enrollment, exit nodes or subnet
  routing. It disables inbound peer services and client routes.
- The host field stores `netbird://100.99.0.2` for a routed example. This
  separates direct and overlay fingerprints and preserves the route through
  the Android vault. Only known peer IPv4 addresses can be dialed. A failed
  overlay dial never retries on the system network. Use a plain host when
  connecting through an existing phone VPN.
- SSH uses a private socket pair. Public-key installation rechecks the
  original peer and fingerprint. Mosh learns the UDP port from that
  authenticated SSH session. Its encrypted datagrams pass through a
  session-local loopback socket restricted to the active Mosh source port.
  A network generation binds both operations to the original enrollment.
- The setup key goes through the WebView and native process in memory. It
  is cleared from the field on submit and excluded from profiles, logs and
  disk configuration. The SDK may retain it until disconnect. Keep setup
  keys out of test defaults, screenshots and command lines.

## Development

Run `mise install` and the normal Android setup. ARM64 and x86_64 builds
compile the Go library through the NDK and package it with the NetBird
license. Desktop builds skip the native library. Go dependency checksums
are tracked in `netbird/go.sum`.

- `mise run test:netbird` checks origin validation, initial synchronization,
  peer selection, bidirectional transfer and cancellation.
- `mise run test:netbird:relay` on Linux requires stock `mosh-server`, a UTF-8
  locale and a C compiler. It starts isolated loopback management, signal
  and relay services with two real embedded peers. It exercises pinned
  key verification, host-key changes, SSH channels, Mosh startup, packet
  loss, Ghostty output, recovery and disconnect. It needs no account or
  installed NetBird client. The fixture certificate only applies to the
  test processes.
- `mise run test:android:avd` covers the route switch and enrollment form.
  See the [roadmap](roadmap.md#embedded-netbird-on-android-experimental)
  for physical acceptance.
