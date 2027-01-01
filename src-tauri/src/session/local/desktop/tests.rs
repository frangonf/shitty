use super::*;
use crate::engine::display::TerminalDisplay;
use crate::engine::snapshot::Snapshot;
use crate::session::{SessionManager, SessionStatus, integration_token};
use crate::ssh::known_hosts::KnownHosts;
use std::os::unix::fs::DirBuilderExt;
use std::path::PathBuf;
use tokio::sync::mpsc;
use tokio::time::timeout;

const GRID: Grid = Grid {
    rows: 24,
    cols: 80,
    cell_width: 8,
    cell_height: 16,
};

struct Shell {
    home: PathBuf,
    manager: SessionManager,
    id: u64,
    events: mpsc::Receiver<SessionEvent>,
}

impl Drop for Shell {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir(&self.home);
    }
}

impl Shell {
    async fn start(manager: &SessionManager) -> Self {
        // Never load the developer's personal shell configuration in tests.
        let home = std::env::temp_dir().join(format!("shitty-pty-{}", integration_token()));
        std::fs::DirBuilder::new()
            .mode(0o700)
            .create(&home)
            .unwrap();
        let mut desktop = Desktop::new(GRID).await.unwrap();
        desktop.account.shell = "/bin/sh".into();
        desktop.account.dir = home.clone();
        let (id, mut events) = manager
            .start_local(GRID, TerminalDisplay::default(), desktop)
            .await
            .unwrap();
        loop {
            match events.recv().await.unwrap() {
                SessionEvent::Status {
                    status: SessionStatus::Connected,
                } => break,
                SessionEvent::Error { message } => panic!("{message}"),
                _ => {}
            }
        }
        Self {
            home,
            manager: manager.clone(),
            id,
            events,
        }
    }

    async fn send(&self, input: &str) {
        self.manager.text(self.id, input.to_owned()).await.unwrap();
    }

    async fn wait(&mut self, matches: impl Fn(&Snapshot, &str) -> bool) -> String {
        while let Some(event) = self.events.recv().await {
            match event {
                SessionEvent::FrameReady => {
                    let frame =
                        Snapshot::decode(&self.manager.frame(self.id).await.unwrap()).unwrap();
                    let text: String = frame
                        .cells
                        .iter()
                        .map(|cell| {
                            char::from_u32(cell.cp)
                                .filter(|c| *c != '\0')
                                .unwrap_or(' ')
                        })
                        .collect();
                    if matches(&frame, &text) {
                        return text;
                    }
                }
                SessionEvent::Error { message } => panic!("{message}"),
                _ => {}
            }
        }
        panic!("shell exited before expected output")
    }

    async fn finish(&mut self) -> Option<u32> {
        let mut exit = None;
        let mut disconnected = false;
        while let Some(event) = self.events.recv().await {
            match event {
                SessionEvent::Error { message } => panic!("{message}"),
                SessionEvent::ExitStatus { status } => exit = Some(status),
                SessionEvent::Status {
                    status: SessionStatus::Disconnected,
                } => disconnected = true,
                _ => {}
            }
        }
        assert!(disconnected);
        assert!(self.manager.frame(self.id).await.is_err());
        exit
    }
}

#[test]
fn shells_inherit_only_locale_and_display_settings() {
    let app = |key: &str| match key {
        "DISPLAY" => Some(":0".into()),
        "XAUTHORITY" => Some("/run/user/1/auth".into()),
        "LANG" => Some("de_DE.UTF-8".into()),
        "SSH_AUTH_SOCK" | "LD_LIBRARY_PATH" => panic!("unexpected {key}"),
        _ => None,
    };
    let expected = [
        ("LANG", "de_DE.UTF-8".into()),
        ("DISPLAY", ":0".into()),
        // Without this, X programs cannot use the inherited display.
        ("XAUTHORITY", "/run/user/1/auth".into()),
    ];
    assert_eq!(inherited(false, app), expected);
    assert_eq!(inherited(true, app), expected);
    // Finder starts apps without any locale.
    assert_eq!(
        inherited(true, |_| None),
        [("LC_CTYPE", "en_US.UTF-8".into())]
    );
    assert!(inherited(false, |_| None).is_empty());
}

#[tokio::test]
async fn interactive_shell_has_a_controlling_tty_and_observes_resize() {
    timeout(Duration::from_secs(10), async {
        let manager = SessionManager::new(KnownHosts::default(), None);
        let mut first = Shell::start(&manager).await;
        let mut second = Shell::start(&manager).await;
        assert_ne!(first.id, second.id);
        assert!(manager.connected(first.id).await.is_err());
        first
            .send("test -t 0 && test -t 1 && test -t 2 && stty size </dev/tty\r")
            .await;
        first.wait(|_, text| text.contains("24 80")).await;
        manager.resize(first.id, 33, 91, 9, 17).await.unwrap();
        first.send("stty size\r").await;
        first
            .wait(|frame, text| frame.cols == 91 && text.contains("33 91"))
            .await;
        second.send("stty size\r").await;
        second
            .wait(|frame, text| frame.cols == 80 && text.contains("24 80"))
            .await;
        first.send("exit 7\r").await;
        assert_eq!(first.finish().await, Some(7));
        second.send("exit\r").await;
        assert_eq!(second.finish().await, Some(0));
    })
    .await
    .expect("interactive shell deadline");
}

#[tokio::test]
async fn a_job_that_ignores_input_keeps_showing_output() {
    timeout(Duration::from_secs(8), async {
        let manager = SessionManager::new(KnownHosts::default(), None);
        let mut shell = Shell::start(&manager).await;
        shell
            .send("stty raw -echo; printf 'ready=%d!' 1; sleep 1; printf 'later=%d!' 2; sleep 15\r")
            .await;
        shell.wait(|_, text| text.contains("ready=1!")).await;
        // More than the kernel buffers, followed by more keys than one write.
        let paste = "a".repeat(512 * 1024);
        manager.paste(shell.id, paste).await.unwrap();
        for _ in 0..100 {
            shell.send("b").await;
        }
        shell.wait(|_, text| text.contains("later=2!")).await;
        manager.disconnect(shell.id).await.unwrap();
        shell.finish().await;
    })
    .await
    .expect("output behind unread input deadline");
}

#[tokio::test]
async fn unread_input_is_bounded() {
    timeout(Duration::from_secs(8), async {
        let manager = SessionManager::new(KnownHosts::default(), None);
        let mut shell = Shell::start(&manager).await;
        shell
            .send("stty raw -echo; printf 'ready=%d!' 1; sleep 15\r")
            .await;
        shell.wait(|_, text| text.contains("ready=1!")).await;
        let paste = "a".repeat(1024 * 1024);
        while manager.paste(shell.id, paste.clone()).await.is_ok() {}
        let mut error = None;
        while let Some(event) = shell.events.recv().await {
            if let SessionEvent::Error { message } = event {
                error = Some(message);
            }
        }
        assert_eq!(
            error.as_deref(),
            Some("Local terminal stopped reading input.")
        );
    })
    .await
    .expect("unread input deadline");
}

#[tokio::test]
async fn line_editing_erases_whole_utf8_characters() {
    timeout(Duration::from_secs(5), async {
        let manager = SessionManager::new(KnownHosts::default(), None);
        let mut shell = Shell::start(&manager).await;
        shell
            .send("read -r line; printf 'bytes=%d!' \"$(printf %s \"$line\" | wc -c)\"\r")
            .await;
        shell.send("é\x7fx\r").await;
        shell.wait(|_, text| text.contains("bytes=1!")).await;
        shell.send("exit\r").await;
        shell.finish().await;
    })
    .await
    .expect("UTF-8 erase deadline");
}

#[tokio::test]
async fn closing_a_terminal_reaps_even_a_child_ignoring_hangup() {
    timeout(Duration::from_secs(8), async {
        let manager = SessionManager::new(KnownHosts::default(), None);
        let mut shell = Shell::start(&manager).await;
        shell
            .send("trap '' HUP; printf 'child=%d!\\n' $$; exec sleep 15\r")
            .await;
        let text = shell
            .wait(|_, text| {
                text.split("child=").any(|s| {
                    s.split_once('!')
                        .is_some_and(|(pid, _)| pid.parse::<i32>().is_ok())
                })
            })
            .await;
        let pid = text
            .split("child=")
            .find_map(|s| s.split_once('!')?.0.parse::<i32>().ok())
            .unwrap();
        manager.disconnect(shell.id).await.unwrap();
        shell.finish().await;
        assert_eq!(unistd::getpgid(Some(Pid::from_raw(pid))), Err(Errno::ESRCH));
    })
    .await
    .expect("shell reaping deadline");
}

#[tokio::test]
async fn closing_a_terminal_kills_a_pipeline_whose_leader_exited() {
    timeout(Duration::from_secs(8), async {
        let manager = SessionManager::new(KnownHosts::default(), None);
        let mut shell = Shell::start(&manager).await;
        // The first command leads the foreground group and exits at once.
        shell
            .send("trap '' HUP; true | sh -c 'sleep 0.3; printf \"child=%d!\\n\" $$; exec sleep 15'\r")
            .await;
        let mut found = None;
        let text = shell
            .wait(|_, text| {
                text.split("child=").any(|s| {
                    s.split_once('!')
                        .is_some_and(|(pid, _)| pid.parse::<i32>().is_ok())
                })
            })
            .await;
        for part in text.split("child=") {
            if let Some((pid, _)) = part.split_once('!')
                && let Ok(pid) = pid.parse::<i32>()
            {
                found = Some(Pid::from_raw(pid));
            }
        }
        let child = found.unwrap();
        let group = unistd::getpgid(Some(child)).unwrap();
        assert_ne!(group, child);
        assert_eq!(unistd::getsid(Some(group)), Err(Errno::ESRCH));
        manager.disconnect(shell.id).await.unwrap();
        shell.finish().await;
        // Another process reaps the orphan shortly after the signal.
        while unistd::getpgid(Some(child)).is_ok() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("pipeline cleanup deadline");
}

#[tokio::test]
#[ignore = "requires Vim and xterm-256color terminfo"]
async fn vim_enters_resizes_and_leaves_the_alternate_screen() {
    timeout(Duration::from_secs(20), async {
        let manager = SessionManager::new(KnownHosts::default(), None);
        let mut shell = Shell::start(&manager).await;
        shell.send("vim -Nu NONE -n -i NONE --noplugin -c 'autocmd VimResized * call setline(1, &lines * 1000 + &columns)'\r").await;
        shell.wait(|frame, _| frame.alt_screen).await;
        shell.send("iReal PTY editor\x1b").await;
        shell
            .wait(|frame, text| frame.alt_screen && text.contains("Real PTY editor") && !text.contains("-- INSERT --"))
            .await;
        manager.resize(shell.id, 35, 100, 8, 16).await.unwrap();
        shell
            .wait(|frame, text| frame.alt_screen && frame.cols == 100 && text.contains("35100"))
            .await;
        shell.send(":q!\r").await;
        shell.wait(|frame, _| !frame.alt_screen).await;
        shell.send("exit 0\r").await;
        assert_eq!(shell.finish().await, Some(0));
    })
    .await
    .expect("Vim PTY deadline");
}
