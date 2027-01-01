//! Real SSH packets between the session manager and one synthetic loopback peer.
use std::{net::Ipv4Addr, sync::Arc, time::Duration};

use russh::{Channel, ChannelMsg, keys::ssh_key::private::Ed25519Keypair, server};
use shitty_lib::engine::snapshot::Snapshot;
use shitty_lib::ssh::known_hosts::KnownHosts;
use shitty_lib::ssh::manager::SessionManager;
use shitty_lib::ssh::session::{Authentication, ConnectOptions, SessionEvent, SessionStatus};
use tokio::{net::TcpListener, sync::mpsc, time::timeout};

type Shell = Channel<server::Msg>;
struct Peer(mpsc::Sender<Shell>);

impl server::Handler for Peer {
    type Error = russh::Error;

    async fn auth_password(
        &mut self,
        user: &str,
        password: &str,
    ) -> Result<server::Auth, Self::Error> {
        assert_eq!((user, password), ("fixture", "test-only"));
        Ok(server::Auth::Accept)
    }

    async fn channel_open_session(
        &mut self,
        channel: Shell,
        reply: server::ChannelOpenHandle,
        _: &mut server::Session,
    ) -> Result<(), Self::Error> {
        reply.accept().await;
        self.0.send(channel).await.unwrap();
        Ok(())
    }
}

async fn accept_shell(server: server::Handle, mut channels: mpsc::Receiver<Shell>) -> Shell {
    let mut shell = loop {
        let mut channel = channels.recv().await.unwrap();
        match channel.wait().await.unwrap() {
            // Preview builds check for zsh. No command or shell is ever executed.
            ChannelMsg::Exec { command, .. } => {
                assert_eq!(command, b"zsh --version");
                channel.close().await.unwrap();
            }
            ChannelMsg::RequestPty {
                col_width: 80,
                row_height: 24,
                pix_width: 720,
                pix_height: 432,
                ..
            } => {
                server.channel_success(channel.id()).await.unwrap();
                break channel;
            }
            other => panic!("unexpected session request {other:?}"),
        }
    };
    loop {
        match shell.wait().await.unwrap() {
            ChannelMsg::SetEnv { .. } => {}
            ChannelMsg::RequestShell { .. } => return shell,
            other => panic!("unexpected PTY request {other:?}"),
        }
    }
}

async fn send(shell: &Shell, bytes: &[u8]) {
    shell.data(bytes).await.unwrap();
}

// Wait for a complete reply before pulling a frame. SSH may split the bytes.
async fn expect_bytes(shell: &mut Shell, mut expected: &[u8]) {
    while !expected.is_empty() {
        match shell.wait().await.unwrap() {
            ChannelMsg::Data { data } if !data.is_empty() => {
                expected = expected
                    .strip_prefix(data.as_ref())
                    .unwrap_or_else(|| panic!("got {data:?}, expected {expected:?}"));
            }
            other => panic!("expected terminal bytes, got {other:?}"),
        }
    }
}

async fn published(manager: &SessionManager, id: u64, rgba: [u8; 4]) -> u64 {
    let frame = Snapshot::decode(&manager.frame(id).await.unwrap()).unwrap();
    assert_eq!(frame.images.len(), 1);
    let image = frame.images[0];
    assert_eq!(
        (image.id, image.pixel_width, image.pixel_height),
        (7, 18, 18)
    );
    let pixels = manager.image(id, image.id, image.generation).await.unwrap();
    assert_eq!(pixels.as_ref(), rgba);
    image.generation
}

#[tokio::test]
async fn ssh_carries_ordered_graphics_replies_edits_and_pixel_resize() {
    timeout(Duration::from_secs(15), async {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let host = Ipv4Addr::LOCALHOST.to_string();
        let key: russh::keys::PrivateKey = Ed25519Keypair::from_seed(&[32; 32]).into();
        let mut known = KnownHosts::default();
        let fingerprint = key.public_key().fingerprint(Default::default());
        known.trust(&host, port, fingerprint.to_string());
        let manager = SessionManager::new(known, None);
        let options = ConnectOptions {
            host,
            port,
            username: "fixture".into(),
            authentication: Authentication::Password {
                password: "test-only".into(),
            },
            cols: 80,
            rows: 24,
            cell_width: 9,
            cell_height: 18,
            graphics: true,
        };
        let (id, mut events) = manager.connect(options, None).await.unwrap();
        let (socket, _) = listener.accept().await.unwrap();
        drop(listener);
        let config = server::Config {
            keys: vec![key],
            ..Default::default()
        };
        let (channels, receive) = mpsc::channel(2);
        let session = server::run_stream(Arc::new(config), socket, Peer(channels))
            .await
            .unwrap();
        let mut shell = accept_shell(session.handle(), receive).await;

        // NUL pixel data cannot name any local resource. Even these probes
        // must be rejected at the medium check, before any path handling.
        let probes = b"\x1b_Ga=q,i=31,t=d,f=24,s=1,v=1;AAAA\x1b\\\
            \x1b_Ga=q,i=32,e=f,r=1,X=1\x1b\\\
            \x1b_Ga=q,i=33,t=f,s=1,v=1;AAAA/w==\x1b\\\
            \x1b_Ga=q,i=34,t=t,s=1,v=1;AAAA/w==\x1b\\\
            \x1b_Ga=q,i=35,t=s,s=1,v=1;AAAA/w==\x1b\\\
            \x1b[c\x1b[?2048h";
        let replies = b"\x1b_Gi=31;OK\x1b\\\x1b_Gi=32,e=f,r=1,X=1;OK\x1b\\\
            \x1b_Gi=33;EINVAL: unsupported medium\x1b\\\
            \x1b_Gi=34;EINVAL: unsupported medium\x1b\\\
            \x1b_Gi=35;EINVAL: unsupported medium\x1b\\\
            \x1b[?62;22;6c\x1b[48;24;80;432;720t";
        send(&shell, probes).await;
        expect_bytes(&mut shell, replies).await;

        send(&shell, b"\x1b_Ga=T,i=7,s=1,v=1,c=2,r=1,C=1,m=1;/wAA\x1b").await;
        send(&shell, b"\\\x1b_Gm=0,q=2;/w==\x1b\\\x1b[5n").await;
        expect_bytes(&mut shell, b"\x1b[0n").await;
        let red = published(&manager, id, [255, 0, 0, 255]).await;
        send(
            &shell,
            b"\x1b_Ga=f,i=7,s=1,v=1,r=1,X=1,q=2;AAD//w==\x1b\\\x1b[5n",
        )
        .await;
        expect_bytes(&mut shell, b"\x1b[0n").await;
        let blue = published(&manager, id, [0, 0, 255, 255]).await;
        assert_ne!(red, blue);
        assert!(manager.image(id, 7, red).await.unwrap().is_empty());

        manager.resize(id, 26, 92, 10, 21).await.unwrap();
        assert!(matches!(
            shell.wait().await,
            Some(ChannelMsg::WindowChange {
                col_width: 92,
                row_height: 26,
                pix_width: 920,
                pix_height: 546,
            })
        ));
        expect_bytes(&mut shell, b"\x1b[48;26;92;546;920t").await;
        manager.graphics(id, false).await.unwrap();
        assert!(manager.image(id, 7, blue).await.unwrap().is_empty());
        send(&shell, b"\x1b_Ga=q,i=36,e=T\x1b\\\x1b[c").await;
        expect_bytes(&mut shell, b"\x1b[?62;22;6c").await;

        manager.disconnect(id).await.unwrap();
        loop {
            match events.recv().await.unwrap() {
                SessionEvent::Status {
                    status: SessionStatus::Disconnected,
                } => break,
                SessionEvent::Error { message } => panic!("{message}"),
                _ => {}
            }
        }
        session.await.unwrap();
        // A viewer can still be reading its last frame when the session ends.
        timeout(Duration::from_secs(5), async {
            while manager.frame(id).await.is_ok() {
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
        assert!(manager.image(id, 7, blue).await.unwrap().is_empty());
    })
    .await
    .expect("loopback SSH deadline");
}
