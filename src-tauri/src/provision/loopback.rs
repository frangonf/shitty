//! Exercise the real SSH client, channel routing and key verification without
//! running commands, touching a user account or contacting an external host.
use super::*;
use crate::ssh::{
    known_hosts::KnownHosts,
    session::{Authentication, ConnectOptions, SessionEvent, SessionStatus},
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
        if Some(channel) == self.terminal {
            assert_eq!(data, b"exec zmx attach dev");
            return session.channel_success(channel);
        }
        assert!(self.terminal.is_some());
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
    let options = ConnectOptions {
        host: "127.0.0.1".into(),
        port,
        username: "fixture".into(),
        authentication: Authentication::Password {
            password: "test-only".into(),
        },
        cols: 80,
        rows: 24,
        cell_width: 8,
        cell_height: 16,
    };
    let (id, mut events) = manager
        .connect_workspace(options, None, Some("dev".into()))
        .await
        .unwrap();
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
                manager.decide_host_key(id, true).await.unwrap();
            }
            SessionEvent::Status {
                status: SessionStatus::Connected,
            } => break,
            SessionEvent::Error { message } => panic!("{message}"),
            _ => {}
        }
    }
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
