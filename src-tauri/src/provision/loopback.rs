//! Exercise the real SSH client, channel routing and key verification without
//! touching a user account or contacting an external host. Only the opt-in
//! Mosh test launches an external process on loopback.
use super::*;
use crate::ssh::{
    known_hosts::KnownHosts,
    session::{Authentication, ConnectOptions, SessionEvent, SessionStatus, Transport},
};
use russh::{
    Channel, ChannelId, Pty,
    keys::PrivateKey,
    server::{self, Auth, Msg, Session, VerifiedPublicKey},
};
use std::sync::atomic::{AtomicBool, Ordering};

fn fixture(seed: u8) -> PrivateKey {
    russh::keys::ssh_key::private::Ed25519Keypair::from_seed(&[seed; 32]).into()
}

struct Peer {
    bootstrap: Option<Vec<u8>>,
    expected: PublicKey,
    installed: Arc<AtomicBool>,
    terminal: Option<ChannelId>,
    agent: Option<ChannelId>,
}

impl server::Handler for Peer {
    type Error = russh::Error;

    async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, Self::Error> {
        assert_eq!((user, password), ("fixture", "test-only"));
        Ok(Auth::Accept)
    }

    async fn auth_publickey(
        &mut self,
        user: &str,
        key: VerifiedPublicKey<'_>,
    ) -> Result<Auth, Self::Error> {
        if self.installed.load(Ordering::SeqCst)
            && user == "fixture"
            && key.public_key == &self.expected
        {
            Ok(Auth::Accept)
        } else {
            Ok(Auth::reject())
        }
    }

    async fn channel_open_session(
        &mut self,
        _channel: Channel<Msg>,
        reply: server::ChannelOpenHandle,
        _: &mut Session,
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
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        assert!(self.terminal.replace(channel).is_none());
        session.channel_success(channel)
    }

    async fn exec_request(
        &mut self,
        channel: ChannelId,
        data: &[u8],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        if let Some(output) = self.bootstrap.take() {
            assert!(self.terminal.is_none());
            assert_eq!(data, b"exec mosh-server new -s -c 256 -l LANG=C.UTF-8");
            session.channel_success(channel)?;
            for part in output.chunks(7) {
                session.data(channel, part.to_vec())?;
            }
            session.exit_status_request(channel, 0)?;
            return session.close(channel);
        }
        if data == b"exec zmx attach missing" {
            session.channel_success(channel)?;
            session.exit_status_request(channel, 127)?;
            return session.close(channel);
        }
        if Some(channel) == self.terminal {
            assert_eq!(data, b"exec zmx attach dev");
            return session.channel_success(channel);
        }
        assert!(self.terminal.is_some());
        if data.starts_with(b"exec potty ") {
            let response = match data {
                b"exec potty jobs --json --project '/demo project'" => r#"[{"name":"check","id":"45eda644-7391-4100-bab4-160e94ba55ce","started":1,"captured":true,"exitCode":7,"ended":10}]"#,
                b"exec potty result 45eda644-7391-4100-bab4-160e94ba55ce --json --project '/demo project'" => r#"{"id":"45eda644-7391-4100-bab4-160e94ba55ce","transcript":{"text":"line one\nline two","truncated":false}}"#,
                _ => panic!("unexpected Potty request")
            };
            session.channel_success(channel)?;
            for part in response.as_bytes().chunks(13) {
                session.data(channel, part.to_vec())?;
            }
            session.exit_status_request(channel, 0)?;
            return session.close(channel);
        }
        if data == b"exec pi --mode rpc --no-session" {
            self.agent = Some(channel);
            return session.channel_success(channel);
        }
        assert_eq!(data, install_script(&self.expected).unwrap().as_bytes());
        self.installed.store(true, Ordering::SeqCst);
        session.channel_success(channel)?;
        session.exit_status_request(channel, 0)?;
        session.close(channel)
    }

    async fn data(
        &mut self,
        channel: ChannelId,
        data: &[u8],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        assert_eq!(Some(channel), self.agent);
        assert_eq!(data, b"{\"type\":\"get_state\"}\n");
        session.data(
            channel,
            b"{\"type\":\"response\",\"command\":\"get_state\",\"success\":true}\n".to_vec(),
        )?;
        session.exit_status_request(channel, 0)?;
        session.close(channel)
    }
}

#[tokio::test(flavor = "current_thread")]
async fn separate_channels_and_pinned_key_login() {
    use crate::key_store::{KeyAlgorithm::*, generate_private};
    for algorithm in [Ed25519, P384, MlDsa44Ed25519, MlDsa87P384] {
        let key = generate_private(algorithm).unwrap();
        tokio::time::timeout(Duration::from_secs(20), exercise_channels(key))
            .await
            .expect("loopback SSH deadline");
    }
}

async fn exercise_channels(key: PrivateKey) {
    let expected = key.public_key().clone();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let installed = Arc::new(AtomicBool::new(false));
    let server = tokio::spawn(async move {
        for seed in [42, 42, 42, 43] {
            let (stream, _) = listener.accept().await.unwrap();
            let config = server::Config {
                keys: vec![fixture(seed)],
                auth_rejection_time: Duration::ZERO,
                auth_rejection_time_initial: Some(Duration::ZERO),
                ..Default::default()
            };
            let peer = Peer {
                bootstrap: None,
                expected: expected.clone(),
                installed: installed.clone(),
                terminal: None,
                agent: None,
            };
            tokio::spawn(async move {
                if let Ok(session) = server::run_stream(Arc::new(config), stream, peer).await {
                    let _ = session.await;
                }
            });
        }
    });
    let manager = SessionManager::new(KnownHosts::default(), None);
    let (id, mut events) = manager
        .connect_workspace(
            options(port),
            None,
            Some("dev".into()),
            Transport::Ssh,
            Default::default(),
        )
        .await
        .unwrap();
    await_connected(&manager, id, &mut events).await;
    let info = manager.connected(id).await.unwrap();
    let host = info.get().unwrap();
    assert!(host.password_login);
    assert_eq!(host.workspace.as_deref(), Some("dev"));
    assert!(verify(host, key.clone()).await.is_err());
    install(host, key.public_key()).await.unwrap();
    verify(host, key.clone()).await.unwrap();
    // The final connection presents a different host key.
    assert!(verify(host, key).await.is_err());
    server.await.unwrap();
    crate::potty::exercise(host).await;
    crate::agent::test_handshake(host.channel().await.unwrap()).await;
    manager.disconnect(id).await.unwrap();
    while let Some(event) = events.recv().await {
        if matches!(
            event,
            SessionEvent::Status {
                status: SessionStatus::Disconnected
            }
        ) {
            return;
        }
    }
    panic!("missing disconnection event")
}

// The client retries a workspace that ends without an exit status.
#[tokio::test]
async fn missing_zmx_reports_its_exit_before_the_error() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        let (stream, _) = listener.accept().await.unwrap();
        let config = server::Config {
            keys: vec![fixture(42)],
            ..Default::default()
        };
        let peer = Peer {
            bootstrap: None,
            expected: fixture(7).public_key().clone(),
            installed: Arc::new(AtomicBool::new(false)),
            terminal: None,
            agent: None,
        };
        if let Ok(session) = server::run_stream(Arc::new(config), stream, peer).await {
            let _ = session.await;
        }
    });
    let manager = SessionManager::new(KnownHosts::default(), None);
    let (id, mut events) = manager
        .connect_workspace(
            target_options("127.0.0.1", port),
            None,
            Some("missing".into()),
            Transport::Ssh,
            Default::default(),
        )
        .await
        .unwrap();
    let ending = tokio::time::timeout(Duration::from_secs(20), async {
        await_connected(&manager, id, &mut events).await;
        let mut ending = Vec::new();
        while let Some(event) = events.recv().await {
            match event {
                SessionEvent::ExitStatus { status } => ending.push(status.to_string()),
                SessionEvent::Error { message } => ending.push(message),
                _ => {}
            }
        }
        ending
    })
    .await
    .expect("loopback SSH deadline");
    assert_eq!(
        ending,
        [
            "127",
            "Remote zmx is unavailable. Install it or select ordinary SSH."
        ]
    );
}

fn options(port: u16) -> ConnectOptions {
    #[cfg(netbird_lab)]
    if let Some(dir) = std::env::var_os("SHITTY_FIXTURE") {
        std::fs::write(std::path::Path::new(&dir).join("tcp"), port.to_string()).unwrap();
        return target_options("netbird://100.99.0.2", 22);
    }
    target_options("127.0.0.1", port)
}

fn target_options(host: &str, port: u16) -> ConnectOptions {
    ConnectOptions {
        host: host.into(),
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
    }
}

async fn await_connected(
    manager: &SessionManager,
    id: u64,
    events: &mut tokio::sync::mpsc::Receiver<SessionEvent>,
) {
    let mut verified = false;
    loop {
        match events.recv().await.unwrap() {
            SessionEvent::HostKeyPrompt { fingerprint, .. } => {
                assert_eq!(
                    fingerprint,
                    fixture(42)
                        .public_key()
                        .fingerprint(Default::default())
                        .to_string()
                );
                verified = true;
                manager.decide_host_key(id, true).await.unwrap();
            }
            SessionEvent::Status {
                status: SessionStatus::Connected,
            } => break,
            SessionEvent::Error { message } => panic!("{message}"),
            _ => {}
        }
    }

    assert!(verified);
}
#[tokio::test]
async fn refuses_mosh_with_a_workspace_before_connecting() {
    let manager = SessionManager::new(KnownHosts::default(), None);
    let error = manager
        .connect_workspace(
            options(22),
            None,
            Some("demo".into()),
            Transport::Mosh,
            Default::default(),
        )
        .await
        .unwrap_err();
    assert!(error.to_string().contains("zmx"));
}

// A loopback relay lets the test interrupt UDP in both directions while
// leaving the server process, session key and remote shell untouched.
async fn relay_mosh(stdout: &mut [u8], paused: Arc<AtomicBool>) {
    use std::net::{Ipv4Addr, SocketAddrV4};
    use tokio::net::UdpSocket;
    let marker = b"MOSH CONNECT ";
    let offset = stdout
        .windows(marker.len())
        .position(|s| s == marker)
        .unwrap()
        + marker.len();
    let port = &mut stdout[offset..offset + 5];
    let server = SocketAddrV4::new(
        Ipv4Addr::LOCALHOST,
        std::str::from_utf8(port).unwrap().parse().unwrap(),
    );
    for candidate in (60000..=61000).rev() {
        let Ok(socket) = UdpSocket::bind((Ipv4Addr::LOCALHOST, candidate)).await else {
            continue;
        };
        #[cfg(netbird_lab)]
        if let Some(dir) = std::env::var_os("SHITTY_FIXTURE") {
            std::fs::write(
                std::path::Path::new(&dir).join("udp"),
                candidate.to_string(),
            )
            .unwrap();
            port.copy_from_slice(b"61000");
        } else {
            port.copy_from_slice(candidate.to_string().as_bytes());
        }
        #[cfg(not(netbird_lab))]
        port.copy_from_slice(candidate.to_string().as_bytes());
        tokio::spawn(async move {
            let mut datagram = [0; 4096];
            let mut client = None;
            while let Ok((size, source)) = socket.recv_from(&mut datagram).await {
                if paused.load(Ordering::SeqCst) {
                    continue;
                }
                let target = if source == std::net::SocketAddr::V4(server) {
                    let Some(addr) = client else { continue };
                    addr
                } else {
                    client = Some(source);
                    server.into()
                };
                socket.send_to(&datagram[..size], target).await.unwrap();
            }
        });
        return;
    }
    panic!("no available UDP test port")
}

#[tokio::test]
#[ignore = "requires stock mosh-server on PATH and a UTF-8 locale"]
async fn stock_mosh_through_verified_ssh_and_ghostty() {
    exercise_mosh().await;
}

async fn exercise_mosh() {
    use crate::engine::snapshot::Snapshot;
    use std::process::{Command, Stdio};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let paused = Arc::new(AtomicBool::new(false));
    let relay_paused = paused.clone();
    let server = tokio::spawn(async move {
        let (stream, _) = listener.accept().await.unwrap();
        let config = server::Config {
            keys: vec![fixture(42)],
            ..Default::default()
        };
        let mut output = Command::new("mosh-server")
            .args([
                "new",
                "-s",
                "-c",
                "256",
                "-l",
                "LANG=C.UTF-8",
                "--",
                "/bin/sh",
                "-c",
                r#"echo READY; read -r line; echo "reply-$line"; read -r more"#,
            ])
            .env("SSH_CONNECTION", "127.0.0.1 55555 127.0.0.1 22")
            .env("LANG", "C.UTF-8")
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .unwrap();
        assert!(output.status.success());
        relay_mosh(&mut output.stdout, relay_paused).await;
        let peer = Peer {
            bootstrap: Some(output.stdout),
            expected: fixture(31).public_key().clone(),
            installed: Arc::new(AtomicBool::new(false)),
            terminal: None,
            agent: None,
        };
        let session = server::run_stream(Arc::new(config), stream, peer)
            .await
            .unwrap();
        let _ = session.await;
    });
    tokio::time::timeout(Duration::from_secs(25), async {
        let manager = SessionManager::new(KnownHosts::default(), None);
        let (id, mut events) = manager
            .connect_workspace(
                options(port),
                None,
                None,
                Transport::Mosh,
                Default::default(),
            )
            .await
            .unwrap();
        await_connected(&manager, id, &mut events).await;
        server.await.unwrap();
        assert!(manager.connected(id).await.is_err());
        assert!(manager.paste(id, "x".repeat(16385)).await.is_err());
        let mut interrupted = false;
        let mut recovered = false;
        loop {
            match events.recv().await.unwrap() {
                SessionEvent::FrameReady => {
                    let frame = Snapshot::decode(&manager.frame(id).await.unwrap()).unwrap();
                    let text: String = frame
                        .cells
                        .iter()
                        .filter_map(|cell| char::from_u32(cell.cp))
                        .collect();
                    assert!(!text.contains("MOSH CONNECT"));
                    if !interrupted && text.contains("READY") {
                        paused.store(true, Ordering::SeqCst);
                        interrupted = true;
                    } else if recovered && text.contains("reply-app") {
                        break;
                    }
                }
                SessionEvent::MoshRoaming { waiting: true } => {
                    assert!(paused.swap(false, Ordering::SeqCst));
                }
                SessionEvent::MoshRoaming { waiting: false } => {
                    assert!(interrupted);
                    recovered = true;
                    manager.text(id, "app\r".into()).await.unwrap();
                }
                SessionEvent::Error { message } => panic!("{message}"),
                _ => {}
            }
        }
        manager.disconnect(id).await.unwrap();
        while let Some(event) = events.recv().await {
            if matches!(
                event,
                SessionEvent::Status {
                    status: SessionStatus::Disconnected
                }
            ) {
                return;
            }
        }
        panic!("no disconnect");
    })
    .await
    .expect("Mosh integration deadline");
}

#[cfg(netbird_lab)]
#[tokio::test]
#[ignore = "requires the isolated management and relay fixture"]
async fn embedded_netbird_ssh_and_mosh() {
    use crate::netbird;
    use std::{path::PathBuf, time::Duration};
    let dir = PathBuf::from(std::env::var_os("SHITTY_FIXTURE").unwrap());
    let url = std::env::var("SHITTY_MANAGEMENT").unwrap();
    assert!(url.starts_with("https://127.0.0.1:"));
    netbird::netbird_join(url, "00000000-0000-4000-8000-000000000001".into())
        .await
        .unwrap();
    assert_eq!(netbird::netbird_status(), Some(true));
    tokio::time::timeout(Duration::from_secs(30), async {
        while !dir.join("ready").exists() {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .expect("fixture peer failed to bind");
    netbird::exercise_restore().await;
    let peers = tokio::time::timeout(Duration::from_secs(15), async {
        loop {
            let peers = netbird::netbird_peers().await.unwrap();
            if !peers.is_empty() {
                break peers;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    })
    .await
    .expect("no overlay peers");
    assert_eq!(peers.len(), 1);
    assert_eq!(peers[0].name, "peer1.shitty.test");
    assert_eq!(peers[0].ip.to_string(), "100.99.0.2");
    assert!(netbird::connect("netbird://100.99.0.3", 22).await.is_err());
    tokio::time::timeout(Duration::from_secs(45), exercise_channels(fixture(33)))
        .await
        .expect("overlay SSH deadline");
    exercise_mosh().await;
    netbird::netbird_leave().await.unwrap();
    assert_eq!(netbird::netbird_status(), Some(false));
    assert!(netbird::connect("netbird://100.99.0.2", 22).await.is_err());
}
