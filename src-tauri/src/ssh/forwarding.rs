//! Ephemeral TCP forwards belong to the authenticated SSH connection. They
//! never open another transport or pass data through the terminal actor.
use std::collections::BTreeMap;
use std::net::{IpAddr, Ipv4Addr};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Weak};
use std::time::Duration;

use russh::client;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{Mutex, oneshot, watch};
use tokio::task::{JoinHandle, JoinSet};
use tokio::time::timeout;

use super::manager::SessionManager;
use super::session::{ClientHandler, ConnectedHost};

#[cfg(test)]
mod loopback;

const MAX_FORWARDS: usize = 8;
const MAX_CONNECTIONS: usize = 16;
const OPEN_TIMEOUT: Duration = Duration::from_secs(12);
const CANCEL_TIMEOUT: Duration = Duration::from_secs(3);
const LOOPBACK: &str = "127.0.0.1";
const ENDED: &str = "Connection ended.";
static NEXT_ID: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Copy, Debug, serde::Deserialize, serde::Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum Direction {
    Local,
    Remote,
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ForwardRequest {
    direction: Direction,
    listen_port: u16,
    destination_host: String,
    destination_port: u16,
}

impl ForwardRequest {
    fn validate(&self) -> Result<(), String> {
        if self.listen_port < 1024 {
            return Err("Choose a listening port from 1024 to 65535.".into());
        }
        if self.destination_port == 0 {
            return Err("Choose a destination port from 1 to 65535.".into());
        }
        if !valid_host(&self.destination_host) {
            return Err("Enter a destination hostname or IP address.".into());
        }
        Ok(())
    }
}

fn valid_host(host: &str) -> bool {
    if let Ok(ip) = host.parse::<IpAddr>() {
        let ip = ip.to_canonical();
        return !ip.is_unspecified() && !ip.is_multicast() && ip != Ipv4Addr::BROADCAST;
    }
    // Some system resolvers treat older octal, short or hexadecimal IPv4
    // forms as addresses. Require a canonical IP or an unambiguous DNS name.
    host.len() <= 253
        && host.split('.').any(|label| {
            if let Some(hex) = label
                .strip_prefix("0x")
                .or_else(|| label.strip_prefix("0X"))
            {
                !hex.bytes().all(|b| b.is_ascii_hexdigit())
            } else {
                label.bytes().any(|b| b.is_ascii_alphabetic())
            }
        })
        && host.split('.').all(|label| {
            let bytes = label.as_bytes();
            bytes.len() <= 63
                && bytes.first().is_some_and(u8::is_ascii_alphanumeric)
                && bytes.last().is_some_and(u8::is_ascii_alphanumeric)
                && bytes
                    .iter()
                    .all(|b| b.is_ascii_alphanumeric() || *b == b'-')
        })
}

#[derive(Clone, Debug, serde::Serialize)]
pub(crate) struct Forward {
    id: u64,
    #[serde(flatten)]
    request: ForwardRequest,
}

#[derive(Debug)]
struct Active {
    forward: Forward,
    listener: Listener,
}

#[derive(Debug)]
enum Listener {
    Local {
        stop: oneshot::Sender<()>,
        task: JoinHandle<()>,
    },
    Remote(JoinSet<()>),
}

impl Listener {
    async fn stop(self) {
        match self {
            Self::Local { stop, task } => {
                let _ = stop.send(());
                let _ = task.await;
            }
            Self::Remote(mut connections) => connections.shutdown().await,
        }
    }
}

// forwarded-tcpip carries no listener generation. A late open must never
// reach a different destination, even after a successful cancellation.
#[derive(Debug)]
enum RemotePort {
    Reserved,
    Released(ForwardRequest),
}

#[derive(Debug, Default)]
pub(super) struct Forwards {
    // Serialize starts and stops, but never block russh's inbound callback
    // on a request that needs that same SSH event loop to deliver its reply.
    changes: Mutex<BTreeMap<u16, RemotePort>>,
    active: Mutex<BTreeMap<u64, Active>>,
    ended: watch::Sender<bool>,
    opening: Arc<Mutex<JoinSet<()>>>,
}

impl Forwards {
    pub(super) async fn shutdown(&self) {
        self.ended.send_replace(true);
        let mut ports = self.changes.lock().await;
        ports.clear();
        let active = std::mem::take(&mut *self.active.lock().await);
        for rule in active.into_values() {
            rule.listener.stop().await;
        }
        self.opening.lock().await.shutdown().await;
    }

    async fn list(&self) -> Result<Vec<Forward>, String> {
        let active = self.active.lock().await;
        if *self.ended.borrow() {
            return Err(ENDED.into());
        }
        Ok(active.values().map(|a| a.forward.clone()).collect())
    }

    pub(super) async fn incoming(
        &self,
        channel: russh::Channel<client::Msg>,
        address: &str,
        port: u32,
        origin: &str,
        origin_port: u32,
        reply: client::ChannelOpenHandle,
    ) {
        // Never dial an address supplied by the server. Only a confirmed
        // listener on this SSH connection authorizes a user-selected target.
        if address != LOOPBACK
            || !(1..=65535).contains(&origin_port)
            || !origin
                .parse::<IpAddr>()
                .is_ok_and(|ip| ip.to_canonical().is_loopback())
        {
            return;
        }
        let mut active = self.active.lock().await;
        if *self.ended.borrow() {
            return;
        }
        let Some((request, connections)) = active.values_mut().find_map(|rule| {
            let request = &rule.forward.request;
            match &mut rule.listener {
                Listener::Remote(connections) if u32::from(request.listen_port) == port => {
                    Some((request, connections))
                }
                _ => None,
            }
        }) else {
            return;
        };
        while connections.try_join_next().is_some() {}
        if connections.len() >= MAX_CONNECTIONS {
            return;
        }
        let request = request.clone();
        connections.spawn(async move {
            let connect =
                TcpStream::connect((request.destination_host.as_str(), request.destination_port));
            let Ok(Ok(mut socket)) = timeout(OPEN_TIMEOUT, connect).await else {
                reply.reject(russh::ChannelOpenFailure::ConnectFailed).await;
                return;
            };
            reply.accept().await;
            let _ = tokio::io::copy_bidirectional(&mut socket, &mut channel.into_stream()).await;
        });
    }

    async fn bind_remote(
        &self,
        client: &client::Handle<ClientHandler>,
        ports: &mut BTreeMap<u16, RemotePort>,
        request: &ForwardRequest,
        deadline: impl Future<Output = ()>,
    ) -> Result<(), String> {
        let port = request.listen_port;
        if let Some(binding) = ports.get(&port)
            && !matches!(binding, RemotePort::Released(previous) if previous == request)
        {
            return Err(
                "Choose another server port or start a new SSH session to reuse this one.".into(),
            );
        }
        // Keep the reservation on timeout, cancellation or loss of the caller.
        let previous = ports.insert(port, RemotePort::Reserved);
        let mut ended = self.ended.subscribe();
        let result = tokio::select! {
            biased;
            _ = ended.wait_for(|done| *done) => return Err(ENDED.into()),
            result = client.tcpip_forward(LOOPBACK, u32::from(port)) => Some(result),
            _ = deadline => None,
        };
        match result {
            Some(Ok(0)) => Ok(()), // A fixed port has no reply payload.
            Some(Err(russh::Error::RequestDenied)) => {
                if let Some(previous) = previous {
                    ports.insert(port, previous);
                } else {
                    ports.remove(&port);
                }
                Err("The SSH server declined the listening port. Check its forwarding policy or try another port.".into())
            }
            Some(Err(_)) => Err(ENDED.into()),
            _ => {
                // Queue cancellation behind the original request. A late
                // success never adds a route or frees the reservation.
                self.cancel_remote(client, port).await?;
                Err("The SSH server did not confirm the requested listening port.".into())
            }
        }
    }

    async fn cancel_remote(
        &self,
        client: &client::Handle<ClientHandler>,
        port: u16,
    ) -> Result<(), String> {
        let mut ended = self.ended.subscribe();
        tokio::select! {
            biased;
            _ = ended.wait_for(|done| *done) => Ok(()),
            result = timeout(CANCEL_TIMEOUT, client.cancel_tcpip_forward(LOOPBACK, u32::from(port))) => {
                match result {
                    Ok(Ok(())) => Ok(()),
                    _ => Err("Device forwarding is off. The SSH server did not confirm closing its port. Disconnect SSH to release it.".into()),
                }
            }
        }
    }
}

impl ConnectedHost {
    async fn start_forward(&self, request: ForwardRequest) -> Result<Forward, String> {
        request.validate()?;
        let mut ports = self.forwards.changes.lock().await;
        let client = self.client.upgrade().ok_or(ENDED)?;
        if *self.forwards.ended.borrow() || client.is_closed() {
            return Err(ENDED.into());
        }
        {
            let active = self.forwards.active.lock().await;
            if active.len() >= MAX_FORWARDS {
                return Err(
                    "Stop a forward before adding another. This session allows eight.".into(),
                );
            }
            if active.values().any(|rule| {
                rule.forward.request.direction == request.direction
                    && rule.forward.request.listen_port == request.listen_port
            }) {
                return Err("This listening port is already forwarded.".into());
            }
        }
        let listener = match request.direction {
            Direction::Local => {
                let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, request.listen_port))
                    .await
                    .map_err(|_| "Could not listen on that device port. Try another port.")?;
                let (stop, stopped) = oneshot::channel();
                let task = tokio::spawn(serve_local(
                    listener,
                    self.client.clone(),
                    request.clone(),
                    self.forwards.opening.clone(),
                    stopped,
                ));
                Listener::Local { stop, task }
            }
            Direction::Remote => {
                self.forwards
                    .bind_remote(
                        &client,
                        &mut ports,
                        &request,
                        tokio::time::sleep(OPEN_TIMEOUT),
                    )
                    .await?;
                Listener::Remote(JoinSet::new())
            }
        };
        let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        let forward = Forward { id, request };
        self.forwards.active.lock().await.insert(
            id,
            Active {
                forward: forward.clone(),
                listener,
            },
        );
        Ok(forward)
    }

    async fn stop_forward(&self, id: u64) -> Result<(), String> {
        let mut ports = self.forwards.changes.lock().await;
        // Revoke the route and close every socket before asking the remote
        // server to unbind, even if it later refuses or never responds.
        let rule = self
            .forwards
            .active
            .lock()
            .await
            .remove(&id)
            .ok_or("Forward is no longer active.")?;
        rule.listener.stop().await;
        let request = rule.forward.request;
        if request.direction == Direction::Remote {
            let client = self.client.upgrade().ok_or(ENDED)?;
            self.forwards
                .cancel_remote(&client, request.listen_port)
                .await?;
            ports.insert(request.listen_port, RemotePort::Released(request));
        }
        Ok(())
    }
}

async fn serve_local(
    listener: TcpListener,
    client: Weak<client::Handle<ClientHandler>>,
    request: ForwardRequest,
    opening: Arc<Mutex<JoinSet<()>>>,
    mut stopped: oneshot::Receiver<()>,
) {
    let mut connections = JoinSet::new();
    loop {
        tokio::select! {
            biased;
            _ = &mut stopped => break,
            Some(_) = connections.join_next() => {}
            accepted = listener.accept() => {
                let Ok((mut socket, peer)) = accepted else {
                    // Back off on transient resource exhaustion.
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    continue;
                };
                if connections.len() >= MAX_CONNECTIONS {
                    continue;
                }
                let Some(client) = client.upgrade() else { break };
                // SSH has no way to retract a channel-open request. Keep the
                // bounded waiters alive for the session so a late confirmation
                // still gets a CLOSE after the socket times out or is stopped.
                let mut opening = opening.lock().await;
                while opening.try_join_next().is_some() {}
                if opening.len() >= MAX_FORWARDS * MAX_CONNECTIONS {
                    continue;
                }
                let (send, receive) = oneshot::channel();
                let destination = request.destination_host.clone();
                opening.spawn(async move {
                    if send.is_closed() {
                        return;
                    }
                    if let Ok(channel) = client.channel_open_direct_tcpip(
                        destination,
                        u32::from(request.destination_port),
                        peer.ip().to_string(),
                        u32::from(peer.port()),
                    ).await {
                        let _ = send.send(channel.into_stream());
                    }
                });
                connections.spawn(async move {
                    if let Ok(Ok(mut stream)) = timeout(OPEN_TIMEOUT, receive).await {
                        let _ = tokio::io::copy_bidirectional(&mut socket, &mut stream).await;
                    }
                });
            }
        }
    }
    drop(listener);
    connections.shutdown().await;
}

#[tauri::command]
pub(crate) async fn session_forward_start(
    session_id: u64,
    request: ForwardRequest,
    manager: tauri::State<'_, SessionManager>,
) -> Result<Forward, String> {
    let connected = manager.connected(session_id).await?;
    connected.get().ok_or(ENDED)?.start_forward(request).await
}

#[tauri::command]
pub(crate) async fn session_forward_list(
    session_id: u64,
    manager: tauri::State<'_, SessionManager>,
) -> Result<Vec<Forward>, String> {
    let connected = manager.connected(session_id).await?;
    connected.get().ok_or(ENDED)?.forwards.list().await
}

#[tauri::command]
pub(crate) async fn session_forward_stop(
    session_id: u64,
    id: u64,
    manager: tauri::State<'_, SessionManager>,
) -> Result<(), String> {
    let connected = manager.connected(session_id).await?;
    connected.get().ok_or(ENDED)?.stop_forward(id).await
}

#[test]
fn validate_explicit_tcp_endpoints() {
    for host in ["localhost", "db-1.test", "127.0.0.1", "::1", "2001:db8::1"] {
        assert!(valid_host(host), "{host}");
    }
    for host in [
        "",
        "a..b",
        "-option",
        "host-",
        "name.",
        "user@host",
        "a:22",
        "[::1]",
        "*",
        "0.0.0.0",
        "::",
        "::ffff:0.0.0.0",
        "224.0.0.1",
        "255.255.255.255",
        "127.1",
        "0x0",
        "0X7F.0.0.1",
        "10.0.0.999",
        "host\0",
        "host\n",
        "two words",
        "a/b",
        "http://host",
        &"a".repeat(64),
    ] {
        assert!(!valid_host(host), "{host}");
    }
    let mut json = serde_json::json!({
        "direction":"local", "listenPort":1024, "destinationHost":"db.test", "destinationPort":65535,
    });
    let mut request: ForwardRequest = serde_json::from_value(json.clone()).unwrap();
    request.validate().unwrap();
    request.listen_port = 1023;
    assert!(request.validate().is_err());
    request.listen_port = 65535;
    request.destination_port = 0;
    assert!(request.validate().is_err());
    json["listenHost"] = "0.0.0.0".into();
    assert!(serde_json::from_value::<ForwardRequest>(json).is_err());
}
