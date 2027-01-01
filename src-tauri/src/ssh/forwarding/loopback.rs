//! Real session manager, SSH and TCP endpoints running entirely on loopback.
use std::sync::{Arc, OnceLock};

use russh::{Channel, ChannelId, Pty, server};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::mpsc;

use super::*;
use crate::ssh::known_hosts::KnownHosts;
use crate::ssh::session::{Authentication, ConnectOptions, SessionEvent, SessionStatus};

const LOCAL: Ipv4Addr = Ipv4Addr::LOCALHOST;

type Pending = (Channel<server::Msg>, server::ChannelOpenHandle);

enum RemotePolicy {
    Allow,
    RejectCancel,
    StallBind(Arc<tokio::sync::Notify>),
}

struct Peer {
    target: u16,
    pending: Option<oneshot::Sender<Pending>>,
    listeners: BTreeMap<u32, JoinHandle<()>>,
    policy: RemotePolicy,
}

impl Drop for Peer {
    fn drop(&mut self) {
        for task in self.listeners.values() {
            task.abort();
        }
    }
}

impl server::Handler for Peer {
    type Error = russh::Error;

    async fn auth_password(&mut self, _: &str, _: &str) -> Result<server::Auth, Self::Error> {
        Ok(server::Auth::Accept)
    }

    async fn channel_open_session(
        &mut self,
        _: Channel<server::Msg>,
        reply: server::ChannelOpenHandle,
        _: &mut server::Session,
    ) -> Result<(), Self::Error> {
        reply.accept().await;
        Ok(())
    }

    async fn pty_request(
        &mut self,
        channel: ChannelId,
        _: &str,
        _: u32,
        _: u32,
        _: u32,
        _: u32,
        _: &[(Pty, u32)],
        session: &mut server::Session,
    ) -> Result<(), Self::Error> {
        session.channel_success(channel)
    }

    async fn exec_request(
        &mut self,
        channel: ChannelId,
        data: &[u8],
        session: &mut server::Session,
    ) -> Result<(), Self::Error> {
        // A preview build may probe zsh before requesting the login shell.
        assert_eq!(data, b"zsh --version");
        session.channel_failure(channel)?;
        session.close(channel)
    }

    async fn channel_open_direct_tcpip(
        &mut self,
        channel: Channel<server::Msg>,
        host: &str,
        port: u32,
        origin: &str,
        origin_port: u32,
        reply: server::ChannelOpenHandle,
        _: &mut server::Session,
    ) -> Result<(), Self::Error> {
        assert_eq!(origin, "127.0.0.1");
        assert!(origin_port > 0);
        if host == "delayed.test" {
            let _ = self.pending.take().unwrap().send((channel, reply));
            return Ok(());
        }
        if host != "service.test" || port != u32::from(self.target) {
            return Ok(()); // Dropping the reply rejects the channel.
        }
        let mut target = TcpStream::connect((LOCAL, self.target)).await.unwrap();
        reply.accept().await;
        tokio::spawn(async move {
            let _ = tokio::io::copy_bidirectional(&mut target, &mut channel.into_stream()).await;
        });
        Ok(())
    }

    async fn tcpip_forward(
        &mut self,
        address: &str,
        port: &mut u32,
        session: &mut server::Session,
    ) -> Result<bool, Self::Error> {
        assert_eq!(address, "127.0.0.1");
        let listen_port = u16::try_from(*port).unwrap();
        assert!(listen_port >= 1024);
        if let RemotePolicy::StallBind(signal) = &self.policy {
            signal.notify_one();
            return std::future::pending().await;
        }
        let Ok(listener) = TcpListener::bind((LOCAL, listen_port)).await else {
            return Ok(false);
        };
        let handle = session.handle();
        let task = tokio::spawn(async move {
            while let Ok((mut socket, peer)) = listener.accept().await {
                let handle = handle.clone();
                tokio::spawn(async move {
                    if let Ok(channel) = handle
                        .channel_open_forwarded_tcpip(
                            "127.0.0.1",
                            u32::from(listen_port),
                            peer.ip().to_string(),
                            u32::from(peer.port()),
                        )
                        .await
                    {
                        let _ =
                            tokio::io::copy_bidirectional(&mut socket, &mut channel.into_stream())
                                .await;
                    }
                });
            }
        });
        assert!(self.listeners.insert(*port, task).is_none());
        Ok(true)
    }

    async fn cancel_tcpip_forward(
        &mut self,
        address: &str,
        port: u32,
        _: &mut server::Session,
    ) -> Result<bool, Self::Error> {
        assert_eq!(address, "127.0.0.1");
        if matches!(self.policy, RemotePolicy::RejectCancel) {
            return Ok(false);
        }
        let Some(task) = self.listeners.remove(&port) else {
            return Ok(false);
        };
        task.abort();
        let _ = task.await;
        Ok(true)
    }
}

struct Fixture {
    manager: SessionManager,
    id: u64,
    events: mpsc::Receiver<SessionEvent>,
    connected: Arc<OnceLock<ConnectedHost>>,
    server: server::Handle,
    transport: JoinHandle<()>,
    target: TcpListener,
    pending: oneshot::Receiver<Pending>,
}

impl Fixture {
    async fn connect() -> Self {
        Self::with_policy(RemotePolicy::Allow).await
    }

    async fn with_policy(policy: RemotePolicy) -> Self {
        let target = TcpListener::bind((LOCAL, 0)).await.unwrap();
        let (delay, pending) = oneshot::channel();
        let peer = Peer {
            target: target.local_addr().unwrap().port(),
            pending: Some(delay),
            listeners: BTreeMap::new(),
            policy,
        };
        let ssh = TcpListener::bind((LOCAL, 0)).await.unwrap();
        let port = ssh.local_addr().unwrap().port();
        let (send, receive) = oneshot::channel();
        let transport = tokio::spawn(async move {
            let (socket, _) = ssh.accept().await.unwrap();
            let config = server::Config {
                keys: vec![
                    russh::keys::ssh_key::private::Ed25519Keypair::from_seed(&[32; 32]).into(),
                ],
                ..Default::default()
            };
            let (handle, session) = server::start_stream(Arc::new(config), socket, peer)
                .await
                .unwrap();
            send.send(handle).unwrap();
            let _ = session.await;
        });
        let manager = SessionManager::new(KnownHosts::default(), None);
        let options = ConnectOptions {
            host: LOCAL.to_string(),
            port,
            username: "fixture".into(),
            authentication: Authentication::Password {
                password: "test-only".into(),
            },
            cols: 80,
            rows: 24,
            cell_width: 8,
            cell_height: 16,
            graphics: false,
        };
        let (id, mut events) = manager.connect(options, None).await.unwrap();
        loop {
            match events.recv().await.unwrap() {
                SessionEvent::HostKeyPrompt { .. } => {
                    assert!(manager.connected(id).await.is_err());
                    manager.decide_host_key(id, true).await.unwrap();
                }
                SessionEvent::Status {
                    status: SessionStatus::Connected,
                } => break,
                SessionEvent::Error { message } => panic!("{message}"),
                _ => {}
            }
        }
        let connected = manager.connected(id).await.unwrap();
        Self {
            manager,
            id,
            events,
            connected,
            server: receive.await.unwrap(),
            transport,
            target,
            pending,
        }
    }

    fn host(&self) -> &ConnectedHost {
        self.connected.get().unwrap()
    }

    async fn request(&self) -> ForwardRequest {
        let free = TcpListener::bind((LOCAL, 0)).await.unwrap();
        ForwardRequest {
            direction: Direction::Local,
            listen_port: free.local_addr().unwrap().port(),
            destination_host: "service.test".into(),
            destination_port: self.target.local_addr().unwrap().port(),
        }
    }

    async fn remote_request(&self) -> ForwardRequest {
        ForwardRequest {
            direction: Direction::Remote,
            destination_host: LOCAL.to_string(),
            ..self.request().await
        }
    }

    async fn incoming(&self, port: u16) -> Result<Channel<server::Msg>, russh::Error> {
        self.server
            .channel_open_forwarded_tcpip("127.0.0.1", u32::from(port), "127.0.0.1", 54321)
            .await
    }

    async fn disconnected(mut self) {
        while let Some(event) = self.events.recv().await {
            if matches!(
                event,
                SessionEvent::Status {
                    status: SessionStatus::Disconnected
                }
            ) {
                assert!(self.host().forwards.active.lock().await.is_empty());
                assert!(self.host().forwards.list().await.is_err());
                assert!(
                    self.host()
                        .start_forward(self.request().await)
                        .await
                        .is_err()
                );
                return;
            }
        }
        panic!("missing disconnection event");
    }
}

async fn roundtrip(mut source: TcpStream, mut target: TcpStream) {
    // Include binary data across several SSH packets. A TCP half-close must
    // let the destination read EOF before producing its response.
    let payload: Vec<u8> = (0..=255).cycle().take(100_000).collect();
    source.write_all(&payload).await.unwrap();
    source.shutdown().await.unwrap();
    let mut received = Vec::new();
    target.read_to_end(&mut received).await.unwrap();
    assert_eq!(received, payload);
    target.write_all(b"ok").await.unwrap();
    target.shutdown().await.unwrap();
    received.clear();
    source.read_to_end(&mut received).await.unwrap();
    assert_eq!(received, b"ok");
}

#[tokio::test]
async fn local_forward_is_bidirectional_and_stops_open_connections() {
    timeout(Duration::from_secs(15), async {
        let fixture = Fixture::connect().await;
        let host = fixture.host();
        let request = fixture.request().await;
        let port = request.listen_port;
        let local = host.start_forward(request.clone()).await.unwrap();
        assert!(host.start_forward(request).await.is_err());
        let expected = serde_json::json!({
            "id": local.id,
            "direction": "local",
            "listenPort": port,
            "destinationHost": "service.test",
            "destinationPort": fixture.target.local_addr().unwrap().port(),
        });
        assert_eq!(serde_json::to_value(&local).unwrap(), expected);
        let unsolicited = fixture
            .server
            .channel_open_forwarded_tcpip("127.0.0.1", u32::from(port), "127.0.0.1", 54321)
            .await;
        assert!(unsolicited.is_err());
        let mut denied = fixture.request().await;
        denied.destination_host = "denied.test".into();
        let denied = host.start_forward(denied).await.unwrap();
        let mut socket = TcpStream::connect((LOCAL, denied.request.listen_port))
            .await
            .unwrap();
        assert_eq!(socket.read(&mut [0]).await.unwrap(), 0);
        assert_eq!(host.forwards.list().await.unwrap().len(), 2);

        let mut held = TcpStream::connect((LOCAL, port)).await.unwrap();
        let mut held_target = fixture.target.accept().await.unwrap().0;
        let source = TcpStream::connect((LOCAL, port)).await.unwrap();
        let target = fixture.target.accept().await.unwrap().0;
        roundtrip(source, target).await;
        host.stop_forward(local.id).await.unwrap();
        assert_eq!(held.read(&mut [0]).await.unwrap(), 0);
        assert_eq!(held_target.read(&mut [0]).await.unwrap(), 0);
        assert!(TcpListener::bind((LOCAL, port)).await.is_ok());
        assert!(host.stop_forward(local.id).await.is_err());
        let remaining = host.forwards.list().await.unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, denied.id);
        fixture.manager.disconnect(fixture.id).await.unwrap();
        assert!(
            TcpListener::bind((LOCAL, denied.request.listen_port))
                .await
                .is_ok()
        );
        fixture.disconnected().await;
    })
    .await
    .expect("loopback SSH deadline");
}

#[tokio::test]
async fn stopping_during_open_closes_a_late_channel() {
    timeout(Duration::from_secs(10), async {
        let mut fixture = Fixture::connect().await;
        let mut request = fixture.request().await;
        request.destination_host = "delayed.test".into();
        let local = fixture.host().start_forward(request).await.unwrap();
        let mut socket = TcpStream::connect((LOCAL, local.request.listen_port))
            .await
            .unwrap();
        let (mut channel, reply) = (&mut fixture.pending).await.unwrap();
        fixture.host().stop_forward(local.id).await.unwrap();
        assert_eq!(socket.read(&mut [0]).await.unwrap(), 0);
        reply.accept().await;
        assert!(matches!(
            channel.wait().await,
            Some(russh::ChannelMsg::Close) | None
        ));
        fixture.manager.disconnect(fixture.id).await.unwrap();
        fixture.disconnected().await;
    })
    .await
    .expect("late channel deadline");
}

#[tokio::test]
async fn bounded_rules_and_streams_end_on_transport_loss() {
    timeout(Duration::from_secs(15), async {
        let fixture = Fixture::connect().await;
        let host = fixture.host();
        for _ in 0..MAX_FORWARDS {
            host.start_forward(fixture.request().await).await.unwrap();
        }
        assert!(host.start_forward(fixture.request().await).await.is_err());
        let forwards = host.forwards.list().await.unwrap();
        let port = forwards[0].request.listen_port;
        // Observe our listener owners. Another parallel fixture can acquire a
        // released ephemeral port before this test gets to bind it again.
        let listeners: Vec<_> = host
            .forwards
            .active
            .lock()
            .await
            .values()
            .map(|rule| match &rule.listener {
                Listener::Local { task, .. } => task.abort_handle(),
                Listener::Remote(_) => panic!("expected a local forward"),
            })
            .collect();
        assert_eq!(listeners.len(), MAX_FORWARDS);
        assert!(listeners.iter().all(|task| !task.is_finished()));
        let mut clients = Vec::new();
        let mut targets = Vec::new();
        for _ in 0..MAX_CONNECTIONS {
            clients.push(TcpStream::connect((LOCAL, port)).await.unwrap());
            targets.push(fixture.target.accept().await.unwrap().0);
        }
        let mut extra = TcpStream::connect((LOCAL, port)).await.unwrap();
        assert_eq!(extra.read(&mut [0]).await.unwrap(), 0);
        fixture.transport.abort();
        fixture.disconnected().await;
        assert!(listeners.iter().all(|task| task.is_finished()));
        for mut client in clients {
            assert_eq!(client.read(&mut [0]).await.unwrap(), 0);
        }
    })
    .await
    .expect("loopback SSH deadline");
}

#[tokio::test]
async fn remote_forward_uses_the_confirmed_port_and_closes_both_ends() {
    timeout(Duration::from_secs(15), async {
        let fixture = Fixture::connect().await;
        let host = fixture.host();
        let occupied = TcpListener::bind((LOCAL, 0)).await.unwrap();
        let mut request = fixture.remote_request().await;
        let port = occupied.local_addr().unwrap().port();
        request.listen_port = port;
        assert!(host.start_forward(request.clone()).await.is_err());
        assert!(host.forwards.list().await.unwrap().is_empty());
        assert!(fixture.incoming(port).await.is_err());
        drop(occupied);

        let remote = host.start_forward(request.clone()).await.unwrap();
        assert_eq!(
            serde_json::to_value(&remote).unwrap()["direction"],
            "remote"
        );
        assert!(host.start_forward(request.clone()).await.is_err());
        let local = host.start_forward(fixture.request().await).await.unwrap();
        assert_eq!(host.forwards.list().await.unwrap().len(), 2);
        for listen in [port, local.request.listen_port] {
            let source = TcpStream::connect((LOCAL, listen)).await.unwrap();
            let target = fixture.target.accept().await.unwrap().0;
            roundtrip(source, target).await;
        }

        let mut source = TcpStream::connect((LOCAL, port)).await.unwrap();
        let mut target = fixture.target.accept().await.unwrap().0;
        source.write_all(b"x").await.unwrap();
        assert_eq!(target.read_u8().await.unwrap(), b'x');
        host.stop_forward(remote.id).await.unwrap();
        assert_eq!(target.read(&mut [0]).await.unwrap(), 0);
        assert_eq!(source.read(&mut [0]).await.unwrap(), 0);
        assert!(TcpListener::bind((LOCAL, port)).await.is_ok());
        assert!(fixture.incoming(port).await.is_err());
        assert_eq!(host.forwards.list().await.unwrap()[0].id, local.id);

        let mut changed = request.clone();
        changed.destination_port = local.request.listen_port;
        assert!(host.start_forward(changed).await.is_err());
        let restarted = host.start_forward(request).await.unwrap();
        assert_ne!(restarted.id, remote.id);
        assert!(host.stop_forward(remote.id).await.is_err());
        host.stop_forward(restarted.id).await.unwrap();
        fixture.manager.disconnect(fixture.id).await.unwrap();
        fixture.disconnected().await;
    })
    .await
    .expect("remote loopback deadline");
}

#[tokio::test]
async fn remote_channels_must_match_the_session_and_loopback_listener() {
    timeout(Duration::from_secs(15), async {
        let fixture = Fixture::connect().await;
        let other = Fixture::connect().await;
        let request = fixture.remote_request().await;
        let port = request.listen_port;
        let remote = fixture.host().start_forward(request).await.unwrap();
        assert!(other.incoming(port).await.is_err());
        assert!(other.host().stop_forward(remote.id).await.is_err());

        let p = u32::from(port);
        for (address, port, origin, origin_port) in [
            ("0.0.0.0", p, "127.0.0.1", 42),
            ("localhost", p, "127.0.0.1", 42),
            ("127.0.0.1", p + 1, "127.0.0.1", 42),
            ("127.0.0.1", p + 65536, "127.0.0.1", 42),
            ("127.0.0.1", p, "192.0.2.1", 42),
            ("127.0.0.1", p, "127.0.0.1", 0),
            ("127.0.0.1", p, "127.0.0.1", 65536),
        ] {
            let result = fixture
                .server
                .channel_open_forwarded_tcpip(address, port, origin, origin_port)
                .await;
            assert!(matches!(
                result,
                Err(russh::Error::ChannelOpenFailure(
                    russh::ChannelOpenFailure::AdministrativelyProhibited
                ))
            ));
        }
        let mut channels = Vec::new();
        let mut targets = Vec::new();
        for _ in 0..MAX_CONNECTIONS {
            channels.push(fixture.incoming(port).await.unwrap());
            targets.push(fixture.target.accept().await.unwrap().0);
        }
        assert!(fixture.incoming(port).await.is_err());
        fixture.transport.abort();
        fixture.disconnected().await;
        for mut target in targets {
            assert_eq!(target.read(&mut [0]).await.unwrap(), 0);
        }
        other.manager.disconnect(other.id).await.unwrap();
        other.disconnected().await;
    })
    .await
    .expect("remote routing deadline");
}

#[tokio::test]
async fn rejected_cancel_still_revokes_the_route_and_prevents_reuse() {
    timeout(Duration::from_secs(10), async {
        let fixture = Fixture::with_policy(RemotePolicy::RejectCancel).await;
        let host = fixture.host();
        let request = fixture.remote_request().await;
        let port = request.listen_port;
        let remote = host.start_forward(request.clone()).await.unwrap();
        let _channel = fixture.incoming(port).await.unwrap();
        let mut target = fixture.target.accept().await.unwrap().0;
        let error = host.stop_forward(remote.id).await.unwrap_err();
        assert!(error.contains("did not confirm closing"));
        assert_eq!(target.read(&mut [0]).await.unwrap(), 0);
        assert!(host.forwards.list().await.unwrap().is_empty());
        assert!(fixture.incoming(port).await.is_err());
        assert!(
            host.start_forward(request)
                .await
                .unwrap_err()
                .contains("another server port")
        );
        fixture.manager.disconnect(fixture.id).await.unwrap();
        fixture.disconnected().await;
    })
    .await
    .expect("remote cancellation deadline");
}

#[tokio::test]
async fn late_bind_is_cancelled_and_never_activates_a_route() {
    timeout(Duration::from_secs(10), async {
        let fixture = Fixture::connect().await;
        let host = fixture.host();
        let request = fixture.remote_request().await;
        let port = request.listen_port;
        {
            let client = host.client.upgrade().unwrap();
            let mut ports = host.forwards.changes.lock().await;
            // Expire immediately after submitting the request. The server
            // confirms the bind after the client has queued its cancellation.
            let result = host
                .forwards
                .bind_remote(&client, &mut ports, &request, std::future::ready(()))
                .await;
            assert!(
                result
                    .unwrap_err()
                    .contains("did not confirm the requested")
            );
        }
        assert!(host.forwards.list().await.unwrap().is_empty());
        assert!(fixture.incoming(port).await.is_err());
        assert!(TcpListener::bind((LOCAL, port)).await.is_ok());
        assert!(host.start_forward(request).await.is_err());
        fixture.manager.disconnect(fixture.id).await.unwrap();
        fixture.disconnected().await;
    })
    .await
    .expect("late remote bind deadline");
}

#[tokio::test]
async fn remote_target_can_come_online_after_the_listener() {
    timeout(Duration::from_secs(10), async {
        let fixture = Fixture::connect().await;
        let target = tokio::net::TcpSocket::new_v4().unwrap();
        target.bind((LOCAL, 0).into()).unwrap();
        let mut request = fixture.remote_request().await;
        let port = request.listen_port;
        request.destination_port = target.local_addr().unwrap().port();
        fixture.host().start_forward(request).await.unwrap();
        assert!(matches!(
            fixture.incoming(port).await,
            Err(russh::Error::ChannelOpenFailure(
                russh::ChannelOpenFailure::ConnectFailed
            ))
        ));
        let target = target.listen(1).unwrap();
        let _channel = fixture.incoming(port).await.unwrap();
        let mut connected = target.accept().await.unwrap().0;
        fixture.manager.disconnect(fixture.id).await.unwrap();
        assert_eq!(connected.read(&mut [0]).await.unwrap(), 0);
        fixture.disconnected().await;
    })
    .await
    .expect("remote target deadline");
}

#[tokio::test]
async fn disconnect_interrupts_a_stalled_remote_bind() {
    timeout(Duration::from_secs(8), async {
        let signal = Arc::new(tokio::sync::Notify::new());
        let fixture = Fixture::with_policy(RemotePolicy::StallBind(signal.clone())).await;
        let host = fixture.host();
        let request = fixture.remote_request().await;
        let (start, ()) = tokio::join!(host.start_forward(request), async {
            signal.notified().await;
            assert!(host.forwards.list().await.unwrap().is_empty());
            fixture.manager.disconnect(fixture.id).await.unwrap();
        });
        assert_eq!(start.unwrap_err(), ENDED);
        fixture.transport.abort();
        fixture.disconnected().await;
    })
    .await
    .expect("disconnect waited for the remote server");
}
