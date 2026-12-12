use super::Connection;
use std::{
    ffi::{CString, c_char},
    net::{Ipv4Addr, SocketAddr, UdpSocket},
    os::{
        fd::{IntoRawFd, OwnedFd},
        unix::net::UnixStream,
    },
};

unsafe extern "C" {
    fn shitty_netbird_current() -> u64;
    fn shitty_netbird_join(server: *const c_char, key: *const c_char) -> i32;
    fn shitty_netbird_leave() -> i32;
    fn shitty_netbird_dial(generation: u64, address: u32, port: u16, fd: i32, udp: i32) -> usize;
    fn shitty_netbird_udp_alive(handle: usize) -> i32;
    fn shitty_netbird_udp_close(handle: usize);
}

pub(super) fn current() -> u64 {
    // SAFETY: synchronized read of a scalar, no foreign pointers.
    unsafe { shitty_netbird_current() }
}

pub(super) fn join(url: &str, key: &str) -> Result<(), String> {
    let url = CString::new(url.trim()).map_err(|_| "Invalid management URL.")?;
    let mut secret = zeroize::Zeroizing::new(key.trim().as_bytes().to_vec());
    if secret.contains(&0) {
        return Err("Invalid setup key.".into());
    }
    secret.push(0);
    // SAFETY: both NUL-terminated buffers live until return. Go copies them
    // before starting any asynchronous work and retains no Rust pointers.
    match unsafe { shitty_netbird_join(url.as_ptr(), secret.as_ptr().cast()) } {
        0 => Ok(()),
        1 => Err("Use an HTTPS management origin without a path or credentials.".into()),
        2 => Err("A NetBird connection is already active or changing.".into()),
        4 => Err("NetBird timed out. Check the management server and relay.".into()),
        _ => Err("Could not join NetBird. Check the management URL and setup key.".into()),
    }
}

pub(super) fn leave() -> Result<(), String> {
    // SAFETY: the SDK owns all network state and synchronizes disconnects.
    if unsafe { shitty_netbird_leave() } == 0 {
        Ok(())
    } else {
        Err("Could not confirm NetBird shutdown.".into())
    }
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct Destination {
    ip: Ipv4Addr,
    generation: u64,
}

impl Destination {
    pub(super) fn new(ip: Ipv4Addr) -> Result<Self, String> {
        let generation = current();
        if generation == 0 {
            return Err("Join NetBird before connecting to this peer.".into());
        }
        Ok(Self { ip, generation })
    }

    async fn attach(self, port: u16, fd: OwnedFd, udp: bool) -> Result<Option<Handle>, String> {
        tokio::task::spawn_blocking(move || {
            // SAFETY: Go consumes this descriptor exactly once on success or
            // failure. A cancelled task drops any returned UDP handle here.
            let handle = unsafe {
                shitty_netbird_dial(
                    self.generation,
                    u32::from(self.ip),
                    port,
                    fd.into_raw_fd(),
                    i32::from(udp),
                )
            };
            if handle == 0 {
                Err("NetBird peer unavailable. Check its IPv4 address and network policy.".into())
            } else if udp {
                Ok(Some(Handle(handle)))
            } else {
                Ok(None)
            }
        })
        .await
        .map_err(|_| "NetBird dial failed.")?
    }

    pub(super) async fn tcp(self, port: u16) -> Result<Connection, String> {
        let (local, remote) = UnixStream::pair().map_err(io_error)?;
        local.set_nonblocking(true).map_err(io_error)?;
        self.attach(port, remote.into(), false).await?;
        Ok(Box::new(
            tokio::net::UnixStream::from_std(local).map_err(io_error)?,
        ))
    }
}

fn io_error(_: std::io::Error) -> String {
    "Could not open a local NetBird socket.".into()
}

struct Handle(usize);
impl Drop for Handle {
    fn drop(&mut self) {
        // SAFETY: unique owner of the handle, no access possible after drop.
        unsafe { shitty_netbird_udp_close(self.0) }
    }
}

// mosh-rs owns its UDP sockets and changes their source port while roaming.
// Give it a loopback endpoint connected exclusively to the current source.
// The duplicate held by Go shares this kernel socket and its peer filter.
pub(crate) struct Datagrams {
    destination: Destination,
    port: u16,
    socket: UdpSocket,
    client: Option<u16>,
    handle: Option<Handle>,
}

impl Datagrams {
    pub(super) fn bind(destination: Destination, port: u16) -> Result<Self, String> {
        Ok(Self {
            destination,
            port,
            socket: UdpSocket::bind((Ipv4Addr::LOCALHOST, 0)).map_err(io_error)?,
            client: None,
            handle: None,
        })
    }

    pub(super) fn endpoint(&self) -> Result<SocketAddr, String> {
        self.socket.local_addr().map_err(io_error)
    }

    pub(super) async fn follow(&mut self, client: u16) -> Result<(), String> {
        if self.client != Some(client) {
            self.socket
                .connect((Ipv4Addr::LOCALHOST, client))
                .map_err(io_error)?;
            self.client = Some(client);
        }
        if let Some(handle) = &self.handle {
            // SAFETY: the borrowed handle stays valid until Drop.
            if unsafe { shitty_netbird_udp_alive(handle.0) } == 0 {
                return Err("NetBird disconnected during Mosh.".into());
            }
        } else {
            let fd = self.socket.try_clone().map_err(io_error)?;
            self.handle = self.destination.attach(self.port, fd.into(), true).await?;
        }
        Ok(())
    }
}
