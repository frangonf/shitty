# SSH port forwarding

Connect over SSH and open **Settings → Port forwarding**. Each forward belongs to the current connection. Switching sessions, closing Settings or minimizing the app leaves it running. **Stop** closes the listener and its open connections. Disconnecting, detaching from zmx or losing the SSH session ends all its forwards. Reconnecting starts with none.

Forwarding works over an ordinary SSH connection, including one carried by the embedded NetBird peer on Android. Mosh sessions have no forwarding controls. You do not need zmx, a particular shell or a separate forwarding service.

## Reach a service from this device

For a web app listening on the SSH host at `127.0.0.1:3000`, enter the following values.

| Field                            | Value       |
| -------------------------------- | ----------- |
| Device port                      | `8080`      |
| Destination host from SSH server | `127.0.0.1` |
| Destination port                 | `3000`      |

Tap **Start forwarding** and open `http://127.0.0.1:8080` in a browser on this device. This is equivalent to OpenSSH's [local forward](https://man.openbsd.org/ssh.1#L) using `-L 127.0.0.1:8080:127.0.0.1:3000`. Other applications on this device may also reach that listener. Keep authentication enabled on the destination service.

Shitty binds only to the device's IPv4 loopback address. Each connection asks the SSH server to connect to the chosen destination. Use a host name or address the server can reach. The server must allow local TCP forwarding and the requested destination.

## Limits and troubleshooting

- Choose a free listening port from 1024 through 65535. Destination ports range from 1 through 65535. Enter a DNS name, IPv4 address or unbracketed IPv6 address without a scheme, port or path.
- Each SSH session allows eight forwards and each forward allows sixteen simultaneous connections. Excess connections are closed.
- An active listener confirms the port was opened. The destination is contacted on demand. If the connection closes immediately, check the service address, name resolution and SSH forwarding policy. A failed connection leaves the listener available for another attempt.
