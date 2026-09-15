use std::sync::Arc;
use std::time::Duration;

use russh::client;
use russh::keys::key::PrivateKeyWithHashAlg;
use russh::{ChannelMsg, Disconnect, Pty};
use tokio::sync::{mpsc, watch};
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::engine::actor::{TerminalActor, TerminalEvent};
use crate::engine::snapshot::MAX_DIM;
use crate::ssh::known_hosts::HostKeyBroker;

const MAX_HOST_BYTES: usize = 1024;
const MAX_USERNAME_BYTES: usize = 256;
const MAX_PASSWORD_BYTES: usize = 64 * 1024;
const MAX_PRIVATE_KEY_BYTES: usize = 1024 * 1024;
const MAX_CELL_PIXELS: u32 = 16 * 1024;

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
}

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
    pub fn validate(&self) -> Result<(), SessionError> {
        if self.host.trim().is_empty() {
            return Err(SessionError::new("host is required"));
        }
        if self.host.len() > MAX_HOST_BYTES {
            return Err(SessionError::new("host is too long"));
        }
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
    FrameReady,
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

struct ClientHandler {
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
        Ok(self
            .broker
            .verify(&self.host, self.port, &algorithm, &fingerprint)
            .await)
    }
}

pub async fn run_session(
    mut options: ConnectOptions,
    mut terminal: TerminalActor,
    broker: HostKeyBroker,
    events: mpsc::Sender<SessionEvent>,
    mut cancel: watch::Receiver<bool>,
) -> Result<(), SessionError> {
    let result = run_connected(&mut options, &mut terminal, broker, &events, &mut cancel).await;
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
) -> Result<(), SessionError> {
    options.validate()?;
    send_status(events, SessionStatus::Connecting).await?;
    let config = client::Config {
        keepalive_interval: Some(Duration::from_secs(30)),
        keepalive_max: 3,
        nodelay: true,
        ..<_>::default()
    };
    let handler = ClientHandler {
        host: options.host.clone(),
        port: options.port,
        broker,
    };
    let address = (options.host.as_str(), options.port);
    let stream = tokio::select! {
        result = tokio::time::timeout(
            Duration::from_secs(30),
            tokio::net::TcpStream::connect(address),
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
    let authentication = tokio::select! {
        result = async {
            let result = match &options.authentication {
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
    options.authentication.zeroize();
    if !authentication.success() {
        return Err(SessionError::new("SSH authentication failed"));
    }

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
    channel.request_shell(false).await.map_err(display_error)?;
    send_status(events, SessionStatus::Connected).await?;

    let mut exit_status = None;
    loop {
        tokio::select! {
            changed = cancel.changed() => {
                if changed.is_err() || *cancel.borrow() {
                    break;
                }
            }
            message = channel.wait() => {
                match message {
                    Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                        terminal.feed(data).await.map_err(display_error)?;
                    }
                    Some(ChannelMsg::ExitStatus { exit_status: status }) => {
                        exit_status = Some(status);
                    }
                    Some(ChannelMsg::Eof) => {}
                    Some(ChannelMsg::Close) | None => break,
                    _ => {}
                }
            }
            event = terminal.next_event() => {
                let Some(event) = event else { break };
                match event {
                    TerminalEvent::FrameReady => send_event(events, SessionEvent::FrameReady).await?,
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
                    TerminalEvent::Bell => send_event(events, SessionEvent::Bell).await?,
                    TerminalEvent::Title(title) => send_event(events, SessionEvent::Title { title }).await?,
                    TerminalEvent::WorkingDirectory(path) => {
                        send_event(events, SessionEvent::WorkingDirectory { path }).await?;
                    }
                    TerminalEvent::ClipboardDenied => {
                        send_event(events, SessionEvent::ClipboardDenied).await?;
                    }
                }
            }
        }
    }

    if let Some(status) = exit_status {
        send_event(events, SessionEvent::ExitStatus { status }).await?;
    }
    let _ = channel.close().await;
    let _ = client
        .disconnect(Disconnect::ByApplication, "", "English")
        .await;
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
