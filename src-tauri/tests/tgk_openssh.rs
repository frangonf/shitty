//! Run via the private loopback sshd in scripts/smoke-tgk.ts.
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::json;
use shitty_lib::{
    engine::snapshot::Snapshot,
    ssh::{
        known_hosts::KnownHosts,
        manager::SessionManager,
        session::{Authentication, ConnectOptions, SessionEvent, SessionStatus},
    },
};
use std::time::{Duration, Instant};
use tokio::{sync::mpsc::Receiver, time::timeout};

struct Terminal {
    manager: SessionManager,
    id: u64,
    events: Receiver<SessionEvent>,
}

impl Terminal {
    async fn connect() -> Self {
        let value = |name| std::env::var(name).unwrap();
        let host = "127.0.0.1".to_string();
        let port = value("TGK_TEST_PORT").parse().unwrap();
        let mut known = KnownHosts::default();
        known.trust(&host, port, value("TGK_TEST_FINGERPRINT"));
        let manager = SessionManager::new(known, None);
        let options = ConnectOptions {
            host,
            port,
            username: value("TGK_TEST_USER"),
            authentication: Authentication::PrivateKey {
                private_key: std::fs::read_to_string(value("TGK_TEST_KEY")).unwrap(),
                passphrase: None,
            },
            cols: 80,
            rows: 24,
            cell_width: 9,
            cell_height: 18,
            graphics: true,
        };
        let (id, events) = manager.connect(options, None).await.unwrap();
        Self {
            manager,
            id,
            events,
        }
    }

    async fn send(&self, text: &str) {
        self.manager.text(self.id, text.into()).await.unwrap();
    }

    async fn wait(&mut self, stage: &str, mut matches: impl FnMut(&Snapshot, &str, &[u8]) -> bool) {
        let mut last = String::new();
        let start = Instant::now();
        timeout(Duration::from_secs(30), async {
            loop {
                match self.events.recv().await.unwrap() {
                    SessionEvent::FrameReady => {}
                    SessionEvent::Status {
                        status: SessionStatus::Disconnected,
                    } => panic!("disconnected at {stage}"),
                    SessionEvent::Error { message } => panic!("SSH at {stage}: {message}"),
                    SessionEvent::HostKeyPrompt { .. } => panic!("unknown host key"),
                    _ => continue,
                }
                let frame = Snapshot::decode(&self.manager.frame(self.id).await.unwrap()).unwrap();
                last = frame
                    .cells
                    .iter()
                    .map(|c| {
                        char::from_u32(c.cp)
                            .filter(|c| !c.is_control())
                            .unwrap_or(' ')
                    })
                    .collect();
                if frame.images.is_empty() && matches(&frame, &last, &[]) {
                    break;
                }
                for img in &frame.images {
                    let bytes = self
                        .manager
                        .image(self.id, img.id, img.generation)
                        .await
                        .unwrap();
                    if bytes.is_empty() {
                        continue;
                    }
                    assert_eq!(bytes.len(), (img.width * img.height * 4) as usize);
                    if matches(&frame, &last, &bytes) {
                        return;
                    }
                }
            }
        })
        .await
        .unwrap_or_else(|_| panic!("timeout at {stage}, grid {last:?}"));
        eprintln!("{stage} took {:?}", start.elapsed());
    }
}

fn color(bytes: &[u8], rgb: [u8; 3]) -> bool {
    !bytes.is_empty()
        && bytes
            .as_chunks::<4>()
            .0
            .iter()
            .filter(|p| p[0..3] == rgb && p[3] == 255)
            .count()
            > bytes.len() / 32
}

#[tokio::test]
#[ignore = "requires a temporary loopback sshd and the TGK CLI"]
async fn interactive_applications_over_openssh() {
    let mut term = Terminal::connect().await;
    term.wait("vim", |s, text, _| {
        s.alt_screen && text.contains("local fixture")
    })
    .await;
    term.manager.resize(term.id, 26, 84, 9, 18).await.unwrap();
    term.send("A edited\u{1b}:wq\r").await;
    term.wait("inline image", |s, text, pixels| {
        !s.alt_screen && text.contains("vim-ok") && color(pixels, [255, 0, 0])
    })
    .await;
    term.send("\r").await;
    term.wait("chart", |s, text, pixels| {
        !s.alt_screen && text.contains("chart-ok") && color(pixels, [0, 255, 0])
    })
    .await;
    term.send("\r").await;
    term.wait("web page", |s, _, pixels| {
        s.alt_screen && color(pixels, [255, 0, 0])
    })
    .await;
    term.send("x").await;
    term.wait("key changes web page", |_, _, pixels| {
        color(pixels, [0, 0, 255])
    })
    .await;
    term.send("\u{11}").await;
    term.wait("start demo", |s, text, _| {
        !s.alt_screen && text.contains("demo-ready")
    })
    .await;
    term.send("\r").await;
    let mut previous = Vec::new();
    let mut count = 0;
    let output = std::env::var_os("TGK_TEST_REPLAY");
    let mut frames = Vec::new();
    term.wait("animated demo", |s, _, pixels| {
        if s.alt_screen && s.images.len() == 1 && !pixels.is_empty() && previous != pixels {
            previous = pixels.to_vec();
            count += 1;
            if output.is_some() {
                // Only synthetic demo pixels and placement geometry. Do not copy
                // text cells, scrollback or the actual terminal snapshot.
                let mut blank = Snapshot::new(s.cols, s.rows);
                blank.cursor_visible = false;
                blank.cell_width = s.cell_width;
                blank.cell_height = s.cell_height;
                blank.images.clone_from(&s.images);
                frames.push(
                    json!({"grid":STANDARD.encode(blank.encode()), "rgba":STANDARD.encode(pixels)}),
                );
            }
        }
        count >= 8
    })
    .await;
    term.send("\u{11}").await;
    term.wait("return to text", |s, text, _| {
        !s.alt_screen && text.contains("done-ok")
    })
    .await;
    term.manager.disconnect(term.id).await.unwrap();
    if let Some(path) = output {
        serde_json::to_writer(std::fs::File::create_new(path).unwrap(), &frames).unwrap();
    }
}
