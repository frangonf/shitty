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

## Reach a service from the SSH server

Choose **Remote · listen on SSH server**. To let the server reach a service running on your phone at `127.0.0.1:3000`, enter the following values.

| Field                             | Value       |
| --------------------------------- | ----------- |
| Server port                       | `8080`      |
| Destination host from this device | `127.0.0.1` |
| Destination port                  | `3000`      |

Tap **Start remote forwarding**. A client on the SSH server can now use `127.0.0.1:8080`. This corresponds to an OpenSSH [remote forward](https://man.openbsd.org/ssh.1#R) using `-R 127.0.0.1:8080:127.0.0.1:3000`. The server must allow remote forwarding.

Only use trusted SSH servers. The server can reach the chosen service, including a device on your local network if you specify its address. Shitty requests a loopback listener and checks the listening address, port and loopback origin reported by the server. Server settings such as [GatewayPorts](https://man.openbsd.org/sshd_config.5#GatewayPorts) can change where it actually listens. The server controls the addresses it reports. Keep authentication enabled on the service.

The device resolves the destination and opens a TCP connection through its ordinary network, even when SSH itself uses embedded NetBird. Changing networks can change where a name or local IP address leads. Stop a remote forward before switching to an untrusted network.

Stopping a remote forward disables the route on this device before asking the server to close the listener. After a confirmed stop you can reuse that port for the same destination. Choose a different port or a new SSH session to change the destination. If a start times out or the server does not confirm cancellation, Shitty reserves that port until disconnect to keep late connections from reaching a new service.

## Limits and troubleshooting

- Choose a free listening port from 1024 through 65535. Destination ports range from 1 through 65535. Enter a DNS name, IPv4 address or unbracketed IPv6 address without a scheme, port or path.
- Each SSH session allows eight forwards and each forward allows sixteen simultaneous connections. Excess connections are closed.
- An active listener confirms the port was opened. The destination is contacted on demand. If the connection closes immediately, check the service address, name resolution and SSH forwarding policy. A failed connection leaves the listener available for another attempt.
