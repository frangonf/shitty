//! Ephemeral TCP forwards belong to the authenticated SSH connection. They
//! never open another transport or pass data through the terminal actor.
use std::collections::BTreeMap;
use std::net::{IpAddr, Ipv4Addr};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Weak};
use std::time::Duration;

use russh::client;
use tokio::net::TcpListener;
use tokio::sync::{Mutex, oneshot};
use tokio::task::{JoinHandle, JoinSet};
use tokio::time::timeout;

use super::manager::SessionManager;
use super::session::{ClientHandler, ConnectedHost};

#[cfg(test)]
mod loopback;

const MAX_FORWARDS: usize = 8;
const MAX_CONNECTIONS: usize = 16;
const OPEN_TIMEOUT: Duration = Duration::from_secs(12);
const ENDED: &str = "Connection ended.";
static NEXT_ID: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Copy, Debug, serde::Deserialize, serde::Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum Direction {
    Local,
}

#[derive(Clone, Debug, serde::Deserialize, serde::Serialize)]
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
    host.len() <= 253
        && host.bytes().any(|b| b.is_ascii_alphabetic())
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
    stop: oneshot::Sender<()>,
    task: JoinHandle<()>,
}

impl Active {
    async fn stop(self) {
        let _ = self.stop.send(());
        let _ = self.task.await;
    }
}

#[derive(Debug, Default)]
struct Registry {
    closed: bool,
    active: BTreeMap<u64, Active>,
}

#[derive(Debug, Default)]
pub(super) struct Forwards {
    registry: Mutex<Registry>,
    opening: Arc<Mutex<JoinSet<()>>>,
}

impl Forwards {
    pub(super) async fn shutdown(&self) {
        let mut registry = self.registry.lock().await;
        registry.closed = true;
        for active in std::mem::take(&mut registry.active).into_values() {
            active.stop().await;
        }
        self.opening.lock().await.shutdown().await;
    }

    async fn list(&self) -> Result<Vec<Forward>, String> {
        let registry = self.registry.lock().await;
        if registry.closed {
            return Err(ENDED.into());
        }
        Ok(registry
            .active
            .values()
            .map(|a| a.forward.clone())
            .collect())
    }

    async fn stop(&self, id: u64) -> Result<(), String> {
        let mut registry = self.registry.lock().await;
        let active = registry
            .active
            .remove(&id)
            .ok_or("Forward is no longer active.")?;
        active.stop().await;
        Ok(())
    }
}

impl ConnectedHost {
    async fn start_forward(&self, request: ForwardRequest) -> Result<Forward, String> {
        request.validate()?;
        let mut registry = self.forwards.registry.lock().await;
        if registry.closed || self.client.upgrade().is_none_or(|c| c.is_closed()) {
            return Err(ENDED.into());
        }
        if registry.active.len() >= MAX_FORWARDS {
            return Err("Stop a forward before adding another. This session allows eight.".into());
        }
        let (stop, stopped) = oneshot::channel();
        let task = match request.direction {
            Direction::Local => {
                let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, request.listen_port))
                    .await
                    .map_err(|_| "Could not listen on that device port. Try another port.")?;
                tokio::spawn(serve_local(
                    listener,
                    self.client.clone(),
                    request.clone(),
                    self.forwards.opening.clone(),
                    stopped,
                ))
            }
        };
        let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        let forward = Forward { id, request };
        registry.active.insert(
            id,
            Active {
                forward: forward.clone(),
                stop,
                task,
            },
        );
        Ok(forward)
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
    connected.get().ok_or(ENDED)?.forwards.stop(id).await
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
