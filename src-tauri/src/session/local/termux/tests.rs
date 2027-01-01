use super::*;
use crate::engine::display::TerminalDisplay;
use crate::engine::snapshot::Snapshot;
use crate::session::{SessionManager, SessionStatus, integration_token};
use crate::ssh::known_hosts::KnownHosts;
use nix::unistd::getuid;
use std::os::unix::fs::{DirBuilderExt, symlink};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::process::{Child, Command};
use tokio::sync::oneshot;

const GRID: Grid = Grid {
    rows: 24,
    cols: 80,
    cell_width: 8,
    cell_height: 16,
};

struct Prefix(PathBuf);

impl Prefix {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("shitty-helper-{}", integration_token()));
        std::fs::DirBuilder::new()
            .mode(0o700)
            .create(&path)
            .unwrap();
        std::fs::create_dir(path.join("bin")).unwrap();
        // Use the system shell as a stand-in for Termux's login program.
        symlink("/bin/sh", path.join("bin/login")).unwrap();
        Self(path)
    }
}

impl Drop for Prefix {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

async fn helper(prefix: &Path, config: &str, uid: u32) -> Child {
    run_helper(HELPER, prefix, config, uid).await
}

async fn run_helper(source: &str, prefix: &Path, config: &str, uid: u32) -> Child {
    let mut child = Command::new("python3")
        .args(["-I", "-S", "-c", source])
        .env_clear()
        .env("HOME", prefix)
        .env("PREFIX", prefix)
        .env("PATH", "/usr/bin:/bin")
        .current_dir(prefix)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(format!("{config} {uid}\n").as_bytes())
        .await
        .unwrap();
    child
}

/// Open one real helper and run a command in its shell.
async fn open_shell(source: &str, prefix: &Prefix, command: &str) -> (TcpStream, Child) {
    let (send, receive) = oneshot::channel();
    let home = &prefix.0;
    let mut stream = connect(GRID, |config| async move {
        let child = run_helper(source, home, &config, getuid().as_raw()).await;
        assert!(send.send(child).is_ok());
        Ok(())
    })
    .await
    .unwrap();
    stream.write_u16(command.len() as u16).await.unwrap();
    stream.write_all(command.as_bytes()).await.unwrap();
    (stream, receive.await.unwrap())
}

/// Read output until it contains the text, or until the shell exits.
async fn read_until(stream: &mut TcpStream, expected: &str) -> Result<(), u32> {
    let mut tail = Vec::new();
    loop {
        let length = stream.read_u16().await.unwrap();
        if length == 0 {
            return Err(stream.read_u32().await.unwrap());
        }
        let mut chunk = vec![0; usize::from(length)];
        stream.read_exact(&mut chunk).await.unwrap();
        tail.extend(chunk);
        if String::from_utf8_lossy(&tail).contains(expected) {
            return Ok(());
        }
        // Keep enough to match text that spans two frames.
        tail.drain(..tail.len().saturating_sub(expected.len()));
    }
}

async fn check_exit(child: Child, success: bool) {
    let output = child.wait_with_output().await.unwrap();
    assert!(output.stdout.is_empty() && output.stderr.is_empty());
    assert_eq!(output.status.success(), success);
}

fn port(config: &str) -> u16 {
    config.split_whitespace().next().unwrap().parse().unwrap()
}

async fn wait_for_text(
    manager: &SessionManager,
    id: u64,
    events: &mut mpsc::Receiver<SessionEvent>,
    expected: &str,
) {
    while let Some(event) = events.recv().await {
        match event {
            SessionEvent::FrameReady => {
                let frame = Snapshot::decode(&manager.frame(id).await.unwrap()).unwrap();
                let text: String = frame
                    .cells
                    .iter()
                    .filter_map(|cell| char::from_u32(cell.cp))
                    .collect();
                if text.contains(expected) {
                    return;
                }
            }
            SessionEvent::Error { message } => panic!("{message}"),
            _ => {}
        }
    }
    panic!("helper closed unexpectedly");
}

#[tokio::test]
async fn real_helper_opens_one_interactive_pty_and_propagates_exit() {
    timeout(Duration::from_secs(12), async {
        let prefix = Prefix::new();
        let path = prefix.0.clone();
        let (send, receive) = oneshot::channel();
        let driver = Termux {
            grid: GRID,
            launch: move |config: Zeroizing<String>| async move {
                let port = port(&config);
                // An unauthenticated local process cannot occupy the listener indefinitely.
                let stalled = TcpStream::connect((Ipv4Addr::LOCALHOST, port))
                    .await
                    .unwrap();
                let child = helper(&path, &config, getuid().as_raw()).await;
                assert!(send.send((child, stalled)).is_ok());
                Ok(())
            },
        };
        let manager = SessionManager::new(KnownHosts::default(), None);
        let (id, mut events) = manager
            .start_local(GRID, TerminalDisplay::default(), driver)
            .await
            .unwrap();
        let (child, mut stalled) = receive.await.unwrap();
        while let Some(event) = events.recv().await {
            match event {
                SessionEvent::Status {
                    status: SessionStatus::Connected,
                } => break,
                SessionEvent::Error { message } => panic!("{message}"),
                _ => {}
            }
        }
        let mut bytes = vec![];
        stalled.read_to_end(&mut bytes).await.unwrap();
        assert_eq!(bytes.len(), 32);
        assert!(manager.connected(id).await.is_err());
        manager
            .text(id, "test -t 0 && test -t 1 && stty size </dev/tty\r".into())
            .await
            .unwrap();
        wait_for_text(&manager, id, &mut events, "24 80").await;
        manager.resize(id, 38, 96, 10, 22).await.unwrap();
        manager.text(id, "stty size\r".into()).await.unwrap();
        wait_for_text(&manager, id, &mut events, "38 96").await;
        manager.text(id, "exit 7\r".into()).await.unwrap();
        let mut status = None;
        while let Some(event) = events.recv().await {
            match event {
                SessionEvent::ExitStatus { status: code } => status = Some(code),
                SessionEvent::Error { message } => panic!("{message}"),
                _ => {}
            }
        }
        assert_eq!(status, Some(7));
        assert!(manager.frame(id).await.is_err());
        check_exit(child, true).await;
    })
    .await
    .expect("helper session deadline");
}

#[tokio::test]
async fn helper_rejects_another_uid_and_an_unauthenticated_listener() {
    timeout(Duration::from_secs(5), async {
        let prefix = Prefix::new();
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let config = format!("{port} {}{}", integration_token(), integration_token());
        let uid = getuid().as_raw();
        check_exit(helper(&prefix.0, &config, uid + 1).await, false).await;
        let child = helper(&prefix.0, &config, uid).await;
        let (mut socket, _) = listener.accept().await.unwrap();
        socket.write_all(&[0; 32]).await.unwrap();
        let mut answer = [0; 64];
        socket.read_exact(&mut answer).await.unwrap();
        // A reflected helper proof must never authorize a shell.
        let mut response = Vec::from(&answer[32..]);
        response.extend(size(24, 80, 640, 384));
        socket.write_all(&response).await.unwrap();
        check_exit(child, false).await;
        assert!(socket.read_u8().await.is_err());
    })
    .await
    .expect("helper rejection deadline");
}

#[tokio::test]
async fn closes_queued_peers_before_authorizing_one_shell() {
    timeout(Duration::from_secs(5), async {
        let (send, receive) = oneshot::channel();
        let start = tokio::spawn(connect(GRID, move |config| async move {
            assert!(send.send(config).is_ok());
            Ok(())
        }));
        let config = receive.await.unwrap();
        let address = (Ipv4Addr::LOCALHOST, port(&config));
        let (_, key) = config.split_once(' ').unwrap();
        let secret =
            std::array::from_fn(|i| u8::from_str_radix(&key[i * 2..i * 2 + 2], 16).unwrap());
        let mut helper = TcpStream::connect(address).await.unwrap();
        let mut challenge = [0; 32];
        helper.read_exact(&mut challenge).await.unwrap();
        // Queue on the known live listener. A new connection after shutdown
        // could reach another parallel fixture that reused the port.
        let mut queued = TcpStream::connect(address).await.unwrap();
        let nonce = [1; 32];
        let answer = proof(&secret, b"termux-pty-v1", &challenge, &nonce)
            .finalize()
            .into_bytes();
        helper.write_all(&nonce).await.unwrap();
        helper.write_all(&answer).await.unwrap();
        let mut reply = [0; 32];
        helper.read_exact(&mut reply).await.unwrap();
        proof(&secret, b"shitty-pty-v1", &challenge, &nonce)
            .verify_slice(&reply)
            .unwrap();
        // It may have received a challenge, but never an authorization.
        let mut rest = vec![];
        let _ = queued.read_to_end(&mut rest).await;
        assert!(rest.len() <= 32);
        let mut window = [0; 8];
        helper.read_exact(&mut window).await.unwrap();
        assert_eq!(window, size(24, 80, 640, 384));
        helper.write_u8(1).await.unwrap();
        assert!(start.await.unwrap().is_ok());
    })
    .await
    .expect("one-use listener deadline");
}

#[tokio::test]
async fn untrusted_peers_cannot_use_up_a_launch() {
    timeout(Duration::from_secs(10), async {
        let prefix = Prefix::new();
        let (send, receive) = oneshot::channel();
        let home = &prefix.0;
        let stream = connect(GRID, |config| async move {
            let address = (Ipv4Addr::LOCALHOST, port(&config));
            // Fill every slot with silent peers, then queue wrong answers.
            let mut silent = vec![];
            for _ in 0..MAX_CANDIDATES {
                silent.push(TcpStream::connect(address).await.unwrap());
            }
            let wrong = tokio::spawn(async move {
                let mut previous = [0; 32];
                for _ in 0..MAX_CANDIDATES {
                    let mut socket = TcpStream::connect(address).await.unwrap();
                    let mut challenge = [0; 32];
                    socket.read_exact(&mut challenge).await.unwrap();
                    assert_ne!(challenge, previous);
                    previous = challenge;
                    socket.write_all(&[0; 64]).await.unwrap();
                    assert!(socket.read_u8().await.is_err());
                }
            });
            let home = home.clone();
            tokio::spawn(async move {
                wrong.await.unwrap();
                let child = helper(&home, &config, getuid().as_raw()).await;
                assert!(send.send((child, silent)).is_ok());
            });
            Ok(())
        })
        .await
        .unwrap();
        let (child, silent) = receive.await.unwrap();
        for mut socket in silent {
            let mut bytes = vec![];
            let _ = socket.read_to_end(&mut bytes).await;
            assert!(bytes.len() <= 32);
        }
        drop(stream);
        check_exit(child, true).await;
    })
    .await
    .expect("untrusted peer deadline");
}

#[tokio::test]
async fn closing_the_app_socket_kills_a_pipeline_whose_leader_exited() {
    timeout(Duration::from_secs(6), async {
        let prefix = Prefix::new();
        let pid_file = prefix.0.join("pid");
        let (mut stream, child) = open_shell(
            HELPER,
            &prefix,
            "trap '' HUP; true | sh -c 'sleep 0.3; echo $$ >pid; printf \"ready=%d!\" 1; exec sleep 15'\r",
        )
        .await;
        read_until(&mut stream, "ready=1!").await.unwrap();
        let pid = std::fs::read_to_string(pid_file).unwrap();
        let pid = nix::unistd::Pid::from_raw(pid.trim().parse().unwrap());
        let group = nix::unistd::getpgid(Some(pid)).unwrap();
        assert_eq!(
            nix::unistd::getsid(Some(group)),
            Err(nix::errno::Errno::ESRCH)
        );
        drop(stream);
        check_exit(child, true).await;
        while nix::unistd::getpgid(Some(pid)).is_ok() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("helper pipeline deadline");
}

#[tokio::test]
async fn cancelling_during_launch_closes_the_listener_and_removes_the_session() {
    timeout(Duration::from_secs(5), async {
        let manager = SessionManager::new(KnownHosts::default(), None);
        let (send, receive) = oneshot::channel();
        let driver = Termux {
            grid: GRID,
            launch: move |config: Zeroizing<String>| async move {
                send.send(port(&config)).unwrap();
                std::future::pending().await
            },
        };
        let (id, mut events) = manager
            .start_local(GRID, TerminalDisplay::default(), driver)
            .await
            .unwrap();
        let port = receive.await.unwrap();
        let mut queued = TcpStream::connect((Ipv4Addr::LOCALHOST, port))
            .await
            .unwrap();
        manager.disconnect(id).await.unwrap();
        while let Some(event) = events.recv().await {
            assert!(matches!(
                event,
                SessionEvent::Status {
                    status: SessionStatus::Connecting | SessionStatus::Disconnected
                }
            ));
        }
        assert!(manager.frame(id).await.is_err());
        assert!(queued.read_u8().await.is_err());
    })
    .await
    .expect("launch cancellation deadline");
}

#[tokio::test]
async fn frames_are_bounded_on_both_sides_of_the_bridge() {
    timeout(Duration::from_secs(5), async {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let mut peer = TcpStream::connect(listener.local_addr().unwrap())
            .await
            .unwrap();
        let (reader, writer) = listener.accept().await.unwrap().0.into_split();
        let (events, _receive) = mpsc::channel(1);
        let bridge = Bridge {
            reader: Mutex::new(reader),
            writer: Mutex::new(writer),
            events,
        };
        let mut data = vec![b'a'; MAX_CHUNK];
        data.extend_from_slice(b"last");
        bridge
            .write(TerminalEvent::TransportWrite(data.clone()))
            .await
            .unwrap();
        for expected in data.chunks(MAX_CHUNK) {
            let mut chunk = vec![0; usize::from(peer.read_u16().await.unwrap())];
            peer.read_exact(&mut chunk).await.unwrap();
            assert_eq!(chunk, expected);
        }
        peer.write_u16(u16::MAX).await.unwrap();
        assert_eq!(
            bridge.read().await.unwrap_err().kind(),
            io::ErrorKind::InvalidData
        );

        let prefix = Prefix::new();
        let (send, receive) = oneshot::channel();
        let home = &prefix.0;
        let mut stream = connect(GRID, |config| async move {
            let child = helper(home, &config, getuid().as_raw()).await;
            assert!(send.send(child).is_ok());
            Ok(())
        })
        .await
        .unwrap();
        stream.write_u16(u16::MAX).await.unwrap();
        check_exit(receive.await.unwrap(), false).await;
    })
    .await
    .expect("invalid frame deadline");
}

#[tokio::test]
async fn closing_the_app_socket_ends_the_real_helper_and_its_shell() {
    timeout(Duration::from_secs(6), async {
        let prefix = Prefix::new();
        let (send, receive) = oneshot::channel();
        let home = &prefix.0;
        let mut stream = connect(GRID, |config| async move {
            let child = helper(home, &config, getuid().as_raw()).await;
            assert!(send.send(child).is_ok());
            Ok(())
        })
        .await
        .unwrap();
        let command = b"trap '' HUP; printf 'shell=%d!\\n' $$; exec sleep 15\r";
        stream.write_u16(command.len() as u16).await.unwrap();
        stream.write_all(command).await.unwrap();
        let mut data = String::new();
        let pid = loop {
            let mut chunk = vec![0; usize::from(stream.read_u16().await.unwrap())];
            stream.read_exact(&mut chunk).await.unwrap();
            data.push_str(&String::from_utf8_lossy(&chunk));
            if let Some(pid) = data
                .split("shell=")
                .find_map(|s| s.split_once('!')?.0.parse::<i32>().ok())
            {
                break nix::unistd::Pid::from_raw(pid);
            }
        };
        drop(stream);
        check_exit(receive.await.unwrap(), true).await;
        assert_eq!(
            nix::unistd::getpgid(Some(pid)),
            Err(nix::errno::Errno::ESRCH)
        );
    })
    .await
    .expect("helper teardown deadline");
}

#[tokio::test]
async fn shell_starts_with_standard_signals_and_utf8_line_editing() {
    timeout(Duration::from_secs(5), async {
        let prefix = Prefix::new();
        // Python ignores SIGPIPE. Programs in the shell must not inherit that.
        let (mut stream, child) = open_shell(
            HELPER,
            &prefix,
            "{ yes; printf 'code=%d!' $? >/dev/tty; } | head -n 1\r",
        )
        .await;
        read_until(&mut stream, "code=141!").await.unwrap();
        for input in [
            "read -r line; printf 'bytes=%d!' \"$(printf %s \"$line\" | wc -c)\"\r",
            "é\x7fx\r",
        ] {
            stream.write_u16(input.len() as u16).await.unwrap();
            stream.write_all(input.as_bytes()).await.unwrap();
        }
        read_until(&mut stream, "bytes=1!").await.unwrap();
        drop(stream);
        check_exit(child, true).await;
    })
    .await
    .expect("shell defaults deadline");
}

#[tokio::test]
async fn shell_exit_ends_the_session_while_a_background_job_prints() {
    timeout(Duration::from_secs(5), async {
        let prefix = Prefix::new();
        let (mut stream, child) = open_shell(
            HELPER,
            &prefix,
            "(for i in 1 2 3 4 5 6 7 8 9; do for j in 1 2 3 4 5 6 7 8 9; do echo busy; sleep 0.1; done; done) & exit 3\r",
        )
        .await;
        assert_eq!(read_until(&mut stream, "never printed").await, Err(3));
        check_exit(child, true).await;
    })
    .await
    .expect("background output deadline");
}

#[tokio::test]
async fn a_paused_app_does_not_end_the_shell() {
    timeout(Duration::from_secs(30), async {
        let prefix = Prefix::new();
        // Shorten the startup deadline to keep the test quick.
        let source = HELPER.replace("settimeout(10)", "settimeout(1)");
        assert_ne!(source, HELPER);
        let (mut stream, child) = open_shell(
            &source,
            &prefix,
            "yes | head -c 5000000; printf 'end=%d!' 1\r",
        )
        .await;
        // More output than the socket buffers hold, so the helper has to wait.
        tokio::time::sleep(Duration::from_secs(2)).await;
        read_until(&mut stream, "end=1!").await.unwrap();
        drop(stream);
        check_exit(child, true).await;
    })
    .await
    .expect("paused app deadline");
}
