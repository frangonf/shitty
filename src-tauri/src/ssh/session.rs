use std::sync::Arc;
use std::time::Duration;

use russh::client;
use russh::keys::key::PrivateKeyWithHashAlg;
use russh::{ChannelMsg, Disconnect, Pty};
use tokio::sync::{mpsc, watch};
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::engine::actor::{TerminalActor, TerminalEvent};
use crate::engine::snapshot::MAX_DIM;
use crate::ssh::forwarding::Forwards;
use crate::ssh::known_hosts::HostKeyBroker;

mod mosh;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Transport {
    #[default]
    Ssh,
    Mosh,
}

const MAX_HOST_BYTES: usize = 1024;
const MAX_USERNAME_BYTES: usize = 256;
const MAX_PASSWORD_BYTES: usize = 64 * 1024;
const MAX_PRIVATE_KEY_BYTES: usize = 1024 * 1024;
const MAX_CELL_PIXELS: u32 = 16 * 1024;

// Only explicit preview builds may probe or replace the remote login shell.
fn preview_enabled(value: Option<&str>) -> bool {
    value == Some("1")
}
const ZSH_PROBE_COMMAND: &str = "zsh --version";

#[derive(Zeroize, ZeroizeOnDrop, serde::Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Authentication {
    Password {
        password: String,
    },
    PrivateKey {
        private_key: String,
        passphrase: Option<String>,
    },
    SavedKey {
        key_id: String,
        passphrase: Option<String>,
    },
    #[serde(skip)]
    Deferred,
}

/// Unlocks a saved key through the native device-authenticated vault.
///
/// Arguments are the saved-key ID and a human-readable destination shown in
/// the system prompt. The session calls it only after the server's host key
/// has been accepted, immediately before public-key authentication.
pub type SavedKeyUnlock = Arc<
    dyn Fn(
            String,
            String,
        )
            -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<String, String>> + Send>>
        + Send
        + Sync,
>;

pub(crate) type DeferredAuthentication =
    std::pin::Pin<Box<dyn std::future::Future<Output = Result<Authentication, String>> + Send>>;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectOptions {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub authentication: Authentication,
    pub cols: u16,
    pub rows: u16,
    pub cell_width: u32,
    pub cell_height: u32,
}

impl ConnectOptions {
    pub(crate) fn destination(&self) -> String {
        if self.port == 22 {
            format!("{}@{}", self.username, self.host)
        } else {
            format!("{}@{}:{}", self.username, self.host, self.port)
        }
    }

    pub fn validate(&self) -> Result<(), SessionError> {
        if self.host.trim().is_empty() {
            return Err(SessionError::new("host is required"));
        }
        if self.host.len() > MAX_HOST_BYTES {
            return Err(SessionError::new("host is too long"));
        }
        crate::netbird::address(&self.host).map_err(SessionError::new)?;
        if self.username.trim().is_empty() {
            return Err(SessionError::new("username is required"));
        }
        if self.username.len() > MAX_USERNAME_BYTES {
            return Err(SessionError::new("username is too long"));
        }
        if self.port == 0 {
            return Err(SessionError::new("port must be nonzero"));
        }
        if self.cols == 0 || self.rows == 0 || self.cell_width == 0 || self.cell_height == 0 {
            return Err(SessionError::new("terminal dimensions must be nonzero"));
        }
        if self.cols > MAX_DIM
            || self.rows > MAX_DIM
            || self.cell_width > MAX_CELL_PIXELS
            || self.cell_height > MAX_CELL_PIXELS
        {
            return Err(SessionError::new("terminal dimensions are too large"));
        }
        match &self.authentication {
            Authentication::SavedKey { key_id, passphrase } => {
                crate::key_store::validate_id(key_id).map_err(SessionError::new)?;
                if passphrase
                    .as_ref()
                    .is_some_and(|value| value.len() > MAX_PASSWORD_BYTES)
                {
                    return Err(SessionError::new("private-key credentials are too large"));
                }
                Ok(())
            }
            Authentication::Password { password } if password.is_empty() => {
                Err(SessionError::new("password is required"))
            }
            Authentication::Password { password } if password.len() > MAX_PASSWORD_BYTES => {
                Err(SessionError::new("password is too long"))
            }
            Authentication::PrivateKey { private_key, .. } if private_key.trim().is_empty() => {
                Err(SessionError::new("private key is required"))
            }
            Authentication::PrivateKey {
                private_key,
                passphrase,
            } if private_key.len() > MAX_PRIVATE_KEY_BYTES
                || passphrase
                    .as_ref()
                    .is_some_and(|value| value.len() > MAX_PASSWORD_BYTES) =>
            {
                Err(SessionError::new("private-key credentials are too large"))
            }
            _ => Ok(()),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SessionStatus {
    Connecting,
    Authenticating,
    Connected,
    Disconnected,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SessionEvent {
    Status {
        status: SessionStatus,
    },
    MoshRoaming {
        waiting: bool,
    },
    FrameReady,
    UiRevision,
    ShittyUiAvailable {
        available: bool,
    },
    HostKeyPrompt {
        host: String,
        port: u16,
        algorithm: String,
        fingerprint: String,
        previous_fingerprint: Option<String>,
    },
    Bell,
    Title {
        title: String,
    },
    WorkingDirectory {
        path: String,
    },
    ClipboardDenied,
    LongCommandFinished,
    ExitStatus {
        status: u32,
    },
    Error {
        message: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionError(String);

impl SessionError {
    fn new(message: impl Into<String>) -> Self {
        Self(message.into())
    }
}

impl std::fmt::Display for SessionError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl std::error::Error for SessionError {}

pub(crate) struct ClientHandler {
    forwards: std::sync::Weak<Forwards>,
    observed: Arc<std::sync::OnceLock<String>>,
    host: String,
    port: u16,
    broker: HostKeyBroker,
}

impl client::Handler for ClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_key: &russh::keys::PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let public_key = server_key.public_key();
        let algorithm = public_key.algorithm().to_string();
        let fingerprint = public_key.fingerprint(Default::default()).to_string();
        let _ = self.observed.set(fingerprint.clone());
        Ok(self
            .broker
            .verify(&self.host, self.port, &algorithm, &fingerprint)
            .await)
    }

    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: russh::Channel<client::Msg>,
        address: &str,
        port: u32,
        origin: &str,
        origin_port: u32,
        reply: client::ChannelOpenHandle,
        _: &mut client::Session,
    ) -> Result<(), Self::Error> {
        // Dropping an unhandled reply rejects the channel.
        if let Some(forwards) = self.forwards.upgrade() {
            forwards
                .incoming(channel, address, port, origin, origin_port, reply)
                .await;
        }
        Ok(())
    }
}

#[derive(Debug)]
pub(crate) struct ConnectedHost {
    pub(super) forwards: Arc<Forwards>,
    pub peer: crate::netbird::Peer,
    pub workspace: Option<String>,
    pub client: std::sync::Weak<client::Handle<ClientHandler>>,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub fingerprint: String,
    pub password_login: bool,
}

impl ConnectedHost {
    pub async fn channel(&self) -> Result<russh::Channel<client::Msg>, String> {
        let client = self.client.upgrade().ok_or("Connection ended.")?;
        tokio::time::timeout(Duration::from_secs(12), client.channel_open_session())
            .await
            .map_err(|_| "Channel open timed out.")?
            .map_err(|_| "Could not open a channel.".into())
    }
}

pub(crate) struct Launch {
    pub transport: Transport,
    pub workspace: Option<String>,
    pub token: String,
    pub authentication: Option<DeferredAuthentication>,
    pub connected: Arc<std::sync::OnceLock<ConnectedHost>>,
}

pub(crate) async fn run_session(
    mut options: ConnectOptions,
    mut terminal: TerminalActor,
    broker: HostKeyBroker,
    events: mpsc::Sender<SessionEvent>,
    mut cancel: watch::Receiver<bool>,
    launch: Launch,
) -> Result<(), SessionError> {
    let connected = launch.connected.clone();
    let result = run_connected(
        &mut options,
        &mut terminal,
        broker,
        &events,
        &mut cancel,
        launch,
    )
    .await;
    if let Some(host) = connected.get() {
        host.forwards.shutdown().await;
    }
    if let Err(error) = &result {
        let _ = events
            .send(SessionEvent::Error {
                message: error.to_string(),
            })
            .await;
    }
    let _ = events
        .send(SessionEvent::Status {
            status: SessionStatus::Disconnected,
        })
        .await;
    let _ = terminal.close().await;
    result
}

async fn run_connected(
    options: &mut ConnectOptions,
    terminal: &mut TerminalActor,
    broker: HostKeyBroker,
    events: &mpsc::Sender<SessionEvent>,
    cancel: &mut watch::Receiver<bool>,
    launch: Launch,
) -> Result<(), SessionError> {
    options.validate()?;
    send_status(events, SessionStatus::Connecting).await?;
    let config = client::Config {
        keepalive_interval: Some(Duration::from_secs(30)),
        keepalive_max: 3,
        nodelay: true,
        ..<_>::default()
    };
    let observed = Arc::new(std::sync::OnceLock::new());
    let forwards = Arc::new(Forwards::default());
    let handler = ClientHandler {
        forwards: Arc::downgrade(&forwards),
        observed: observed.clone(),
        host: options.host.clone(),
        port: options.port,
        broker,
    };
    let (stream, peer) = tokio::select! {
        result = tokio::time::timeout(
            Duration::from_secs(30),
            crate::netbird::connect(&options.host, options.port),
        ) => result
            .map_err(|_| SessionError::new("SSH connection timed out"))?
            .map_err(display_error)?,
        _ = cancellation(cancel) => return Err(SessionError::new("SSH connection cancelled")),
    };
    let mut client = tokio::select! {
        result = client::connect_stream(Arc::new(config), stream, handler) => {
            result.map_err(display_error)?
        }
        _ = cancellation(cancel) => return Err(SessionError::new("SSH connection cancelled")),
    };

    send_status(events, SessionStatus::Authenticating).await?;
    // Resolve device credentials only after the host key has been accepted.
    if let Some(authentication) = launch.authentication {
        options.authentication = tokio::select! {
            result = authentication => result.map_err(SessionError::new)?,
            _ = cancellation(cancel) => return Err(SessionError::new("SSH authentication cancelled")),
        };
        options.validate()?;
    }
    let authentication = tokio::select! {
        result = async {
            let result = match &options.authentication {
                Authentication::SavedKey { .. } | Authentication::Deferred => {
                    return Err(SessionError::new("Saved credentials could not be resolved."));
                }
                Authentication::Password { password } => client
                    .authenticate_password(options.username.as_str(), password.as_str())
                    .await
                    .map_err(display_error)?,
                Authentication::PrivateKey {
                    private_key,
                    passphrase,
                } => {
                    let private_key = russh::keys::decode_secret_key(
                        private_key,
                        passphrase.as_deref(),
                    )
                    .map_err(display_error)?;
                    let hash = client
                        .best_supported_rsa_hash()
                        .await
                        .map_err(display_error)?
                        .flatten();
                    client
                        .authenticate_publickey(
                            options.username.as_str(),
                            PrivateKeyWithHashAlg::new(Arc::new(private_key), hash),
                        )
                        .await
                        .map_err(display_error)?
                }
            };
            Ok::<_, SessionError>(result)
        } => result?,
        _ = cancellation(cancel) => return Err(SessionError::new("SSH authentication cancelled")),
    };
    let password_login = matches!(options.authentication, Authentication::Password { .. });
    options.authentication.zeroize();
    if !authentication.success() {
        return Err(SessionError::new("SSH authentication failed"));
    }

    if launch.transport == Transport::Mosh {
        return mosh::run(client, peer, options, terminal, events, cancel).await;
    }

    let preview = preview_enabled(option_env!("VITE_SHITTYUI_PREVIEW"));
    let zsh_available = if preview && launch.workspace.is_none() {
        tokio::select! {
            available = remote_has_zsh(&client) => available,
            _ = cancellation(cancel) => return Err(SessionError::new("SSH setup cancelled")),
        }
    } else {
        false
    };
    let launch_zsh = should_launch_zsh_for_shitty_ui(preview, zsh_available);
    let mut channel = tokio::select! {
        result = client.channel_open_session() => result.map_err(display_error)?,
        _ = cancellation(cancel) => return Err(SessionError::new("SSH setup cancelled")),
    };
    channel
        .request_pty(
            true,
            "xterm-256color",
            u32::from(options.cols),
            u32::from(options.rows),
            u32::from(options.cols).saturating_mul(options.cell_width),
            u32::from(options.rows).saturating_mul(options.cell_height),
            &[(Pty::IUTF8, 1)],
        )
        .await
        .map_err(display_error)?;
    match tokio::select! {
        reply = channel.wait() => reply,
        _ = cancellation(cancel) => return Err(SessionError::new("SSH setup cancelled")),
    } {
        Some(ChannelMsg::Success) => {}
        Some(ChannelMsg::Failure) => return Err(SessionError::new("server denied PTY allocation")),
        _ => {
            return Err(SessionError::new(
                "SSH channel closed during PTY allocation",
            ));
        }
    }
    channel
        .set_env(false, "COLORTERM", "truecolor")
        .await
        .map_err(display_error)?;
    if let Some(name) = &launch.workspace {
        channel
            .exec(true, format!("exec zmx attach {name}"))
            .await
            .map_err(display_error)?;
        let started = async {
            loop {
                if let Some(accepted) = request_reply(channel.wait().await.as_ref()) {
                    break accepted;
                }
            }
        };
        let started = tokio::select! {
            result = started => result,
            _ = tokio::time::sleep(Duration::from_secs(15)) => return Err(SessionError::new("Workspace attach timed out")),
            _ = cancellation(cancel) => return Err(SessionError::new("Attach cancelled")),
        };
        if !started {
            return Err(SessionError::new(
                "Could not start zmx. Check that zmx is installed and on PATH.",
            ));
        }
    } else if launch_zsh {
        channel
            .exec(shell_start_wants_reply(), zsh_launch_command(&launch.token))
            .await
            .map_err(display_error)?;
    } else {
        channel
            .request_shell(shell_start_wants_reply())
            .await
            .map_err(display_error)?;
    }
    send_event(
        events,
        SessionEvent::ShittyUiAvailable {
            available: launch_zsh,
        },
    )
    .await?;
    let client = Arc::new(client);
    let _ = launch.connected.set(ConnectedHost {
        forwards,
        peer,
        workspace: launch.workspace.clone(),
        client: Arc::downgrade(&client),
        host: options.host.clone(),
        port: options.port,
        username: options.username.clone(),
        fingerprint: observed
            .get()
            .cloned()
            .ok_or_else(|| SessionError::new("Missing verified host key"))?,
        password_login,
    });
    send_status(events, SessionStatus::Connected).await?;

    let mut exit_status = None;
    let mut pending = None;
    loop {
        tokio::select! {
            changed = cancel.changed() => {
                if changed.is_err() || *cancel.borrow() {
                    break;
                }
            }
            message = channel.wait(), if pending.is_none() => {
                match message {
                    Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                        pending = Some(data);
                    }
                    Some(ChannelMsg::ExitStatus { exit_status: status }) => {
                        exit_status = Some(status);
                    }
                    Some(ChannelMsg::Eof) => {}
                    Some(ChannelMsg::Close) | None => break,
                    _ => {}
                }
            }
            event = terminal.next_event_or_feed(&mut pending) => {
                let Some(event) = event.map_err(display_error)? else { continue };
                match event {
                    TerminalEvent::TransportWrite(bytes) => {
                        channel.data(bytes.as_slice()).await.map_err(display_error)?;
                    }
                    TerminalEvent::WindowChange { rows, cols, pixel_width, pixel_height } => {
                        channel.window_change(
                            u32::from(cols),
                            u32::from(rows),
                            pixel_width,
                            pixel_height,
                        ).await.map_err(display_error)?;
                    }
                    event => forward_event(events, event).await?,
                }
            }
        }
    }

    // Report the exit first. Without it the client treats the end as a lost
    // connection and retries a workspace that cannot start.
    if let Some(status) = exit_status {
        send_event(events, SessionEvent::ExitStatus { status }).await?;
    }
    if launch.workspace.is_some() && exit_status == Some(127) {
        return Err(SessionError::new(
            "Remote zmx is unavailable. Install it or select ordinary SSH.",
        ));
    }
    let _ = channel.close().await;
    let _ = client
        .disconnect(Disconnect::ByApplication, "", "English")
        .await;
    Ok(())
}

async fn forward_event(
    events: &mpsc::Sender<SessionEvent>,
    event: TerminalEvent,
) -> Result<(), SessionError> {
    match event {
        TerminalEvent::FrameReady => send_event(events, SessionEvent::FrameReady).await?,
        TerminalEvent::ShittyUiRevision => send_event(events, SessionEvent::UiRevision).await?,
        TerminalEvent::Bell => send_event(events, SessionEvent::Bell).await?,
        TerminalEvent::Title(title) => send_event(events, SessionEvent::Title { title }).await?,
        TerminalEvent::WorkingDirectory(path) => {
            send_event(events, SessionEvent::WorkingDirectory { path }).await?;
        }
        TerminalEvent::LongCommandFinished => {
            send_event(events, SessionEvent::LongCommandFinished).await?;
        }
        TerminalEvent::ClipboardDenied => {
            send_event(events, SessionEvent::ClipboardDenied).await?;
        }
        TerminalEvent::TransportWrite(_) | TerminalEvent::WindowChange { .. } => {
            unreachable!("transport handles I/O")
        }
    }
    Ok(())
}

async fn send_status(
    events: &mpsc::Sender<SessionEvent>,
    status: SessionStatus,
) -> Result<(), SessionError> {
    send_event(events, SessionEvent::Status { status }).await
}

async fn send_event(
    events: &mpsc::Sender<SessionEvent>,
    event: SessionEvent,
) -> Result<(), SessionError> {
    events
        .send(event)
        .await
        .map_err(|_| SessionError::new("session event receiver closed"))
}

async fn cancellation(cancel: &mut watch::Receiver<bool>) {
    if *cancel.borrow() {
        return;
    }
    let _ = cancel.changed().await;
}

fn display_error(error: impl std::fmt::Display) -> SessionError {
    SessionError::new(error.to_string())
}

/// Whether the server accepted a channel request, or None to keep waiting.
/// OpenSSH grows the channel window before it confirms an exec request.
fn request_reply(message: Option<&ChannelMsg>) -> Option<bool> {
    match message {
        Some(ChannelMsg::WindowAdjusted { .. }) => None,
        message => Some(matches!(message, Some(ChannelMsg::Success))),
    }
}

// Some mobile test servers close channels when shell/exec requests ask for a
// reply. Match the proven ordinary-shell path and infer launch from output.
fn shell_start_wants_reply() -> bool {
    false
}

fn should_launch_zsh_for_shitty_ui(policy_enabled: bool, zsh_available: bool) -> bool {
    policy_enabled && zsh_available
}

async fn remote_has_zsh(client: &client::Handle<ClientHandler>) -> bool {
    let Ok(mut channel) = client.channel_open_session().await else {
        return false;
    };
    if channel.exec(false, ZSH_PROBE_COMMAND).await.is_err() {
        return false;
    }
    let available = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            match channel.wait().await {
                Some(ChannelMsg::ExitStatus { exit_status }) => break exit_status == 0,
                Some(ChannelMsg::Close) | None => break false,
                _ => {}
            }
        }
    })
    .await
    .unwrap_or(false);
    let _ = channel.close().await;
    available
}

fn zsh_launch_command(integration_token: &str) -> String {
    debug_assert!(
        !integration_token.is_empty()
            && integration_token
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric()),
        "integration tokens must be shell-safe"
    );
    const BOOTSTRAP: &str = include_str!("../../../bootstrap/zsh.zsh");
    let encoded = BOOTSTRAP.bytes().fold(String::new(), |mut encoded, byte| {
        use std::fmt::Write as _;
        let _ = write!(encoded, "\\x{byte:02X}");
        encoded
    });
    format!(
        "zsh -c 'u=${{ZDOTDIR:-$HOME}}; \
         d=$(mktemp -d \"${{TMPDIR:-/tmp}}/shitty.XXXXXXXX\") || exec zsh -i; \
         chmod 700 \"$d\"; umask 077; \
         printf %b \"$1\" >\"$d/.zshrc\" || {{ rm -rf -- \"$d\"; exec zsh -i; }}; \
         SHELL=$(command -v zsh); export SHELL; \
         SHITTY_USER_ZDOTDIR=$u; SHITTY_TEMP_ZDOTDIR=$d; \
         SHITTY_OSC133_TOKEN=$2; \
         export SHITTY_USER_ZDOTDIR SHITTY_TEMP_ZDOTDIR SHITTY_OSC133_TOKEN; \
         ZDOTDIR=$d; export ZDOTDIR; exec zsh -d -i' shitty '{encoded}' '{integration_token}'"
    )
}

#[cfg(test)]
mod tests {
    use std::process::Command;

    use super::{
        ZSH_PROBE_COMMAND, shell_start_wants_reply, should_launch_zsh_for_shitty_ui,
        zsh_launch_command,
    };

    #[test]
    fn window_growth_is_not_a_reply_to_a_channel_request() {
        use super::{ChannelMsg, request_reply};
        let grown = ChannelMsg::WindowAdjusted {
            new_size: 2_097_152,
        };
        assert_eq!(request_reply(Some(&grown)), None);
        assert_eq!(request_reply(Some(&ChannelMsg::Success)), Some(true));
        assert_eq!(request_reply(Some(&ChannelMsg::Failure)), Some(false));
        assert_eq!(request_reply(None), Some(false));
    }

    #[test]
    fn ssh_uses_login_shell_unless_the_preview_is_explicit() {
        for setting in [None, Some(""), Some("0"), Some("true")] {
            assert!(!super::preview_enabled(setting));
        }
        assert!(super::preview_enabled(Some("1")));
    }

    #[test]
    fn zsh_first_policy_is_guarded_and_independent_of_the_login_shell() {
        assert_eq!(ZSH_PROBE_COMMAND, "zsh --version");
        assert!(!shell_start_wants_reply());
        assert!(should_launch_zsh_for_shitty_ui(true, true));
        assert!(!should_launch_zsh_for_shitty_ui(false, true));
        assert!(!should_launch_zsh_for_shitty_ui(true, false));
    }

    #[test]
    fn zsh_launch_installs_integration_before_the_first_prompt_and_falls_back() {
        let command = zsh_launch_command("0123abcd");

        assert!(command.starts_with("zsh -c '"));
        assert!(command.contains("SHITTY_OSC133_TOKEN=$2"));
        assert!(command.ends_with("'0123abcd'"));
        assert!(command.contains("mktemp -d"));
        assert!(command.contains("SHELL=$(command -v zsh)"));
        assert!(command.contains("SHITTY_USER_ZDOTDIR"));
        assert!(command.contains("SHITTY_TEMP_ZDOTDIR"));
        assert!(command.contains("ZDOTDIR=$d"));
        assert!(command.contains("exec zsh -d -i"));
        assert!(command.contains("\\x5F\\x5F\\x73\\x68\\x69\\x74\\x74\\x79"));
        assert!(!command.contains("<<"));
        let syntax = Command::new("sh")
            .args(["-n", "-c", &command])
            .output()
            .unwrap();
        assert!(
            syntax.status.success(),
            "{}",
            String::from_utf8_lossy(&syntax.stderr)
        );
    }
}
