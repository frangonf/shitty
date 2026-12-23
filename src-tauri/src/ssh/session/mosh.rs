use super::*;
use mosh_rs::{
    Base64Key, Cell, DiffScreen, DisplayPreference, MoshSession, Screen, screen::Vt100Screen,
};

const START_ERROR: &str =
    "Could not start Mosh. Check mosh-server on PATH and a UTF-8 locale on the server.";

fn parse_bootstrap(stdout: &[u8]) -> Option<(u16, Base64Key)> {
    let mut lines = stdout
        .split(|b| *b == b'\n')
        .filter(|line| line.starts_with(b"MOSH CONNECT "));
    let line = std::str::from_utf8(lines.next()?)
        .ok()?
        .trim_end_matches('\r');
    if lines.next().is_some() {
        return None;
    }
    let (port, key) = line.strip_prefix("MOSH CONNECT ")?.split_once(' ')?;
    if port.len() != 5 || !port.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let port = port.parse::<u16>().ok()?;
    // Only the default server allocation range, on the verified SSH peer.
    if !(60000..=61000).contains(&port) {
        return None;
    }
    Some((port, Base64Key::from_printable(key).ok()?))
}

fn valid_size(rows: u16, cols: u16) -> bool {
    (1..=MAX_DIM).contains(&rows)
        && (1..=MAX_DIM).contains(&cols)
        && u32::from(rows) * u32::from(cols) <= 65536
}

// SSP can revise previously received screen states. Keep a bounded, clonable
// replica and only send the resulting presentation changes to Ghostty.
#[derive(Clone)]
struct Replica(Vt100Screen);
impl Screen for Replica {
    fn feed(&mut self, data: &[u8]) {
        self.0.feed(data);
    }
    fn resize(&mut self, rows: u16, cols: u16) {
        if valid_size(rows, cols) {
            self.0.resize(rows, cols);
        }
    }
    fn rows(&self) -> u16 {
        self.0.rows()
    }
    fn cols(&self) -> u16 {
        self.0.cols()
    }
    fn cursor(&self) -> (u16, u16) {
        self.0.cursor()
    }
    fn cell(&self, row: u16, col: u16) -> Cell {
        self.0.cell(row, col)
    }
    fn text(&self) -> String {
        self.0.text()
    }
}
impl DiffScreen for Replica {
    fn diff_from(&self, previous: &Self) -> Vec<u8> {
        if self.0.inner().size() != previous.0.inner().size() {
            return self.repaint();
        }
        self.0.inner().state_diff(previous.0.inner())
    }
    fn repaint(&self) -> Vec<u8> {
        self.0.inner().state_formatted()
    }
}

fn connect(
    peer: std::net::IpAddr,
    port: u16,
    key: &Base64Key,
    rows: u16,
    cols: u16,
) -> mosh_rs::Result<MoshSession<Replica>> {
    let mut session = MoshSession::connect_with_screen(
        &peer.to_string(),
        port,
        key,
        Replica(Vt100Screen::new(rows, cols)),
    )?;
    session
        .prediction_mut()
        .set_display_preference(DisplayPreference::Never);
    session.send_resize(cols.into(), rows.into());
    Ok(session)
}

const COMMAND: &str = "exec mosh-server new -s -c 256 -l LANG=C.UTF-8";
const UDP_TIMEOUT: &str =
    "Mosh server did not respond. Check UDP ports 60000–61000 on the SSH host.";

async fn bootstrap(
    client: &client::Handle<ClientHandler>,
) -> Result<(u16, Base64Key), SessionError> {
    let failed = || SessionError::new(START_ERROR);
    let mut channel = client.channel_open_session().await.map_err(|_| failed())?;
    channel.exec(true, COMMAND).await.map_err(|_| failed())?;
    // The response contains a bearer secret. Never feed banners, stderr,
    // command output or parser diagnostics into a terminal or IPC error.
    let mut stdout = zeroize::Zeroizing::new(Vec::with_capacity(8192));
    let mut success = false;
    while let Some(message) = channel.wait().await {
        match message {
            ChannelMsg::Data { data } => {
                if stdout.len() + data.len() > 8192 {
                    return Err(failed());
                }
                stdout.extend_from_slice(&data);
            }
            ChannelMsg::ExitStatus { exit_status: 0 } => success = true,
            ChannelMsg::Failure | ChannelMsg::ExitSignal { .. } | ChannelMsg::ExitStatus { .. } => {
                return Err(failed());
            }
            ChannelMsg::Close => break,
            _ => {}
        }
    }
    if !success {
        return Err(failed());
    }
    parse_bootstrap(&stdout).ok_or_else(failed)
}

pub(super) async fn run(
    client: client::Handle<ClientHandler>,
    peer: crate::netbird::Peer,
    options: &ConnectOptions,
    terminal: &mut TerminalActor,
    events: &mpsc::Sender<SessionEvent>,
    cancel: &mut watch::Receiver<bool>,
) -> Result<(), SessionError> {
    use tokio::time::{Instant, sleep_until, timeout};
    if !valid_size(options.rows, options.cols) {
        return Err(SessionError::new("Mosh terminal dimensions are too large."));
    }
    let setup = async {
        let (port, key) = bootstrap(&client).await?;
        let _ = client
            .disconnect(Disconnect::ByApplication, "", "English")
            .await;
        let mut route = peer.mosh(port).map_err(SessionError::new)?;
        let endpoint = route.endpoint().map_err(SessionError::new)?;
        let session = connect(
            endpoint.ip(),
            endpoint.port(),
            &key,
            options.rows,
            options.cols,
        )
        .map_err(|_| SessionError::new("Could not open Mosh UDP socket."))?;
        route
            .follow(session.local_port())
            .await
            .map_err(SessionError::new)?;
        Ok::<_, SessionError>((session, route))
    };
    let (mut session, mut route) = tokio::select! {
        result = timeout(Duration::from_secs(15), setup) =>
            result.map_err(|_| SessionError::new("Mosh startup timed out."))??,
        _ = cancellation(cancel) => return Ok(()),
    };
    drop(client);
    send_event(events, SessionEvent::ShittyUiAvailable { available: false }).await?;
    let mut pending = None;
    let mut connected = false;
    let mut waiting = false;
    let mut tick = Instant::now();
    let deadline = tick + Duration::from_secs(15);
    let mut unacknowledged = 0;
    let mut last_input = None;
    loop {
        tokio::select! {
            _ = cancellation(cancel) => break,
            _ = events.closed() => break,
            _ = sleep_until(deadline), if !connected => return Err(SessionError::new(UDP_TIMEOUT)),
            _ = sleep_until(tick), if pending.is_none() => {
                let changes = session.pump_ready()
                    .map_err(|_| SessionError::new("Mosh synchronization failed."))?;
                route.follow(session.local_port()).await.map_err(SessionError::new)?;
                if session.finished() {
                    return Ok(());
                }
                if !changes.is_empty() {
                    if !connected {
                        send_status(events, SessionStatus::Connected).await?;
                        connected = true;
                    }
                    // Ghostty may already have resized locally. Repaint on the
                    // server's resize acknowledgement to realign the two grids.
                    let resized = changes.iter().any(|e| matches!(e, mosh_rs::HostEvent::Resize { .. }));
                    let data = if resized {
                        session.advance();
                        session.repaint()
                    } else {
                        session.render()
                    };
                    if !data.is_empty() {
                        pending = Some(bytes::Bytes::from(data));
                    }
                }
                let health = session.link_health();
                let stalled = health.since_heard_ms >= 5000 || health.since_ack_ms >= 5000;
                if connected && stalled != waiting {
                    waiting = stalled;
                    send_event(events, SessionEvent::MoshRoaming { waiting }).await?;
                }
                // The ACK timestamp is the send time of the acknowledged state.
                if last_input.is_some_and(|sent: Instant|
                    sent.elapsed().as_millis() > u128::from(health.since_ack_ms) + 1
                ) {
                    unacknowledged = 0;
                    last_input = None;
                }
                tick = Instant::now() + Duration::from_millis(session.wait_time_ms().clamp(5, 40));
            }
            event = terminal.next_event_or_feed(&mut pending) => {
                let Some(event) = event.map_err(display_error)? else { continue };
                match event {
                    TerminalEvent::TransportWrite(bytes) => {
                        unacknowledged += bytes.len();
                        if unacknowledged > 64 * 1024 {
                            return Err(SessionError::new("Too much unacknowledged input for Mosh."));
                        }
                        last_input = Some(Instant::now());
                        session.send_input(&bytes);
                        tick = Instant::now();
                    }
                    TerminalEvent::WindowChange { cols, rows, .. } => {
                        if !valid_size(rows, cols) {
                            return Err(SessionError::new("Mosh terminal dimensions are too large."));
                        }
                        session.send_resize(cols.into(), rows.into());
                        tick = Instant::now();
                    }
                    event => forward_event(events, event).await?,
                }
            }
        }
    }
    session.shutdown();
    let _ = timeout(Duration::from_millis(750), async {
        while !session.finished() && session.pump_ready().is_ok() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bootstrap_accepts_one_canonical_key_only() {
        let line = "MOSH CONNECT 60001 AAAAAAAAAAAAAAAAAAAAAA\r\n";
        assert_eq!(
            parse_bootstrap(format!("banner\n{line}").as_bytes())
                .unwrap()
                .0,
            60001
        );
        for bad in [
            line.repeat(2),
            line.replace("60001", "22"),
            line.replace("60001", "61001"),
            line.replace("60001", "65536"),
            line.replace("AA\r", "AB\r"),
            line.replace("AA\r", "AA extra\r"),
            String::new(),
        ] {
            assert!(parse_bootstrap(bad.as_bytes()).is_none());
        }
    }

    #[test]
    fn replica_rejects_bad_remote_dimensions() {
        let mut screen = Replica(Vt100Screen::new(24, 80));
        for (r, c) in [(0, 80), (24, 0), (1024, 1024), (u16::MAX, 1)] {
            screen.resize(r, c);
            assert_eq!(screen.0.inner().size(), (24, 80));
        }
    }

    #[test]
    #[ignore = "requires stock mosh-server on PATH and a UTF-8 locale"]
    fn stock_mosh_roams_and_resizes() {
        use std::{
            process::{Command, Stdio},
            time::Instant,
        };
        let script = r#"echo READY; read -r line; echo "received-$line"; stty size; read -r more"#;
        let output = Command::new("mosh-server")
            .args([
                "new",
                "-i",
                "127.0.0.1",
                "-c",
                "256",
                "--",
                "/bin/sh",
                "-c",
                script,
            ])
            .env("LANG", "C.UTF-8")
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .unwrap();
        assert!(output.status.success());
        let (port, key) = parse_bootstrap(&output.stdout).expect(START_ERROR);
        let mut session =
            connect(std::net::Ipv4Addr::LOCALHOST.into(), port, &key, 24, 80).unwrap();
        let start = Instant::now();
        let mut roamed = false;
        let mut done = false;
        let mut received = false;
        while !session.finished() && start.elapsed() < Duration::from_secs(10) {
            if !session.pump_ready().unwrap().is_empty() {
                session.render();
                let screen = session.displayed_text();
                if !roamed && screen.contains("READY") {
                    let before = session.local_port();
                    session.roam_now();
                    assert_ne!(before, session.local_port());
                    session.send_resize(93, 31);
                    roamed = true;
                } else if roamed && session.displayed().rows() == 31 && !done {
                    session.send_input(b"test\r");
                    done = true;
                } else if done && screen.contains("received-test") && screen.contains("31 93") {
                    received = true;
                    session.shutdown();
                }
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(received && session.finished());
    }
}
