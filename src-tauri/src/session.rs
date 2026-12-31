//! Common session lifecycle and terminal commands. The SSH adapter alone
//! supplies an authenticated host and host-key decision capability.
#[cfg(any(target_os = "linux", target_os = "macos", target_os = "android"))]
pub(crate) mod local;
mod registry;

use crate::blocks::ShittyUiSnapshot;
use crate::engine::actor::{ActorError, TerminalEvent};
use crate::engine::display::TerminalDisplay;
use crate::engine::ghostty::{KeyInput, MouseInput, ViewportScroll};
use crate::engine::snapshot::MAX_DIM;
use crate::ssh::manager::{RemoteAccess, SshState};
use tokio::sync::{mpsc, watch};

use registry::Registry;
pub(crate) use registry::{Driver, SessionIo};

const MAX_TEXT_BYTES: usize = 64 * 1024;
const MAX_PASTE_BYTES: usize = 1024 * 1024;
const MAX_CELL_PIXELS: u32 = 16 * 1024;
const MAX_SCROLL_DELTA: u32 = 10_000;

#[derive(Clone, Copy, Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Grid {
    pub rows: u16,
    pub cols: u16,
    pub cell_width: u32,
    pub cell_height: u32,
}

impl Grid {
    pub(crate) fn validate(self) -> Result<(), SessionError> {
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
        Ok(())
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
    pub(crate) fn new(message: impl Into<String>) -> Self {
        Self(message.into())
    }
}

impl std::fmt::Display for SessionError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl std::error::Error for SessionError {}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManagerError(String);

impl ManagerError {
    pub(crate) fn new(message: impl Into<String>) -> Self {
        Self(message.into())
    }
}

impl std::fmt::Display for ManagerError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl std::error::Error for ManagerError {}

impl From<ActorError> for ManagerError {
    fn from(error: ActorError) -> Self {
        Self::new(error.to_string())
    }
}

impl From<SessionError> for ManagerError {
    fn from(error: SessionError) -> Self {
        Self::new(error.to_string())
    }
}

#[derive(Debug, Clone)]
pub struct SessionManager {
    pub(crate) sessions: Registry<Option<RemoteAccess>>,
    pub(crate) ssh: SshState,
}

impl SessionManager {
    pub async fn frame(&self, session_id: u64) -> Result<Vec<u8>, ManagerError> {
        self.sessions
            .entry(session_id)
            .await?
            .terminal
            .frame()
            .await
            .map_err(Into::into)
    }

    pub async fn graphics(&self, session_id: u64, enabled: bool) -> Result<(), ManagerError> {
        let entry = self.sessions.entry(session_id).await?;
        if !entry
            .access
            .is_some_and(|remote| remote.supports_graphics())
        {
            return Err(ManagerError::new("Terminal images require SSH."));
        }
        entry
            .terminal
            .graphics(enabled, None)
            .await
            .map_err(Into::into)
    }

    /// The end of a session revokes its images. A viewer reading its last
    /// frame gets the same empty answer as for a replaced generation.
    pub async fn image(
        &self,
        session_id: u64,
        id: u32,
        generation: u64,
    ) -> Result<bytes::Bytes, ManagerError> {
        let Ok(entry) = self.sessions.entry(session_id).await else {
            return Ok(bytes::Bytes::new());
        };
        Ok(entry
            .terminal
            .image(id, generation)
            .await
            .unwrap_or_default())
    }

    pub async fn ui_update(
        &self,
        session_id: u64,
        after: Option<u64>,
    ) -> Result<crate::blocks::SemanticUpdate, ManagerError> {
        self.sessions
            .entry(session_id)
            .await?
            .terminal
            .semantic_update(after)
            .await
            .map_err(Into::into)
    }

    pub async fn ui_snapshot(&self, session_id: u64) -> Result<ShittyUiSnapshot, ManagerError> {
        self.sessions
            .entry(session_id)
            .await?
            .terminal
            .semantic_snapshot()
            .await
            .map_err(Into::into)
    }

    pub async fn key(&self, session_id: u64, input: KeyInput) -> Result<(), ManagerError> {
        self.sessions
            .entry(session_id)
            .await?
            .terminal
            .key(input)
            .await
            .map_err(Into::into)
    }

    pub async fn text(&self, session_id: u64, text: String) -> Result<(), ManagerError> {
        if text.len() > MAX_TEXT_BYTES {
            return Err(ManagerError::new("text input is too large"));
        }
        let entry = self.sessions.entry(session_id).await?;
        if let Some(remote) = entry.access {
            remote.check_input(&text)?;
        }
        entry.terminal.text(text).await.map_err(Into::into)
    }

    pub async fn paste(&self, session_id: u64, text: String) -> Result<(), ManagerError> {
        if text.len() > MAX_PASTE_BYTES {
            return Err(ManagerError::new("paste is too large"));
        }
        let entry = self.sessions.entry(session_id).await?;
        if let Some(remote) = entry.access {
            remote.check_input(&text)?;
        }
        entry.terminal.paste(text).await.map_err(Into::into)
    }

    pub async fn reuse_command(
        &self,
        session_id: u64,
        text: String,
        clear_draft: bool,
    ) -> Result<(), ManagerError> {
        if text.len() > MAX_PASTE_BYTES {
            return Err(ManagerError::new("command is too large"));
        }
        self.sessions
            .entry(session_id)
            .await?
            .terminal
            .reuse_command(text, clear_draft)
            .await
            .map_err(Into::into)
    }

    pub async fn focus(&self, session_id: u64, focused: bool) -> Result<(), ManagerError> {
        self.sessions
            .entry(session_id)
            .await?
            .terminal
            .focus(focused)
            .await
            .map_err(Into::into)
    }

    pub async fn display(
        &self,
        session_id: u64,
        display: TerminalDisplay,
    ) -> Result<(), ManagerError> {
        self.sessions
            .entry(session_id)
            .await?
            .terminal
            .display(display)
            .await
            .map_err(Into::into)
    }

    pub async fn scroll(&self, session_id: u64, delta_rows: i32) -> Result<(), ManagerError> {
        if delta_rows.unsigned_abs() > MAX_SCROLL_DELTA {
            return Err(ManagerError::new("terminal scroll delta is too large"));
        }
        self.sessions
            .entry(session_id)
            .await?
            .terminal
            .scroll(ViewportScroll::Delta(delta_rows))
            .await
            .map_err(Into::into)
    }

    pub async fn scroll_to_bottom(&self, session_id: u64) -> Result<(), ManagerError> {
        self.sessions
            .entry(session_id)
            .await?
            .terminal
            .scroll(ViewportScroll::Bottom)
            .await
            .map_err(Into::into)
    }

    pub async fn mouse(&self, session_id: u64, input: MouseInput) -> Result<(), ManagerError> {
        self.sessions
            .entry(session_id)
            .await?
            .terminal
            .mouse(input)
            .await
            .map_err(Into::into)
    }

    pub async fn resize(
        &self,
        session_id: u64,
        rows: u16,
        cols: u16,
        cell_width: u32,
        cell_height: u32,
    ) -> Result<(), ManagerError> {
        Grid {
            rows,
            cols,
            cell_width,
            cell_height,
        }
        .validate()
        .map_err(|_| ManagerError::new("invalid terminal dimensions"))?;
        self.sessions
            .entry(session_id)
            .await?
            .terminal
            .resize(rows, cols, cell_width, cell_height)
            .await
            .map_err(Into::into)
    }

    pub async fn disconnect(&self, session_id: u64) -> Result<(), ManagerError> {
        let entry = self.sessions.entry(session_id).await?;
        entry
            .cancel
            .send(true)
            .map_err(|_| ManagerError::new("session is already disconnected"))?;
        // Release listeners even if the terminal is blocked on SSH or IPC.
        if let Some(remote) = entry.access {
            remote.shutdown().await;
        }
        Ok(())
    }
}

pub(crate) async fn forward_event(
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

pub(crate) async fn send_status(
    events: &mpsc::Sender<SessionEvent>,
    status: SessionStatus,
) -> Result<(), SessionError> {
    send_event(events, SessionEvent::Status { status }).await
}

pub(crate) async fn send_event(
    events: &mpsc::Sender<SessionEvent>,
    event: SessionEvent,
) -> Result<(), SessionError> {
    events
        .send(event)
        .await
        .map_err(|_| SessionError::new("session event receiver closed"))
}

pub(crate) async fn cancellation(cancel: &mut watch::Receiver<bool>) {
    if *cancel.borrow() {
        return;
    }
    let _ = cancel.changed().await;
}

pub(crate) fn display_error(error: impl std::fmt::Display) -> SessionError {
    SessionError::new(error.to_string())
}

/// Opaque per-session tag attached to the shell integration's OSC 133
/// markers. Programs that render their own untagged zones stay out of the
/// block layer. It must be unguessable and is kept out of the remote
/// environment, so programs run in the session cannot forge trusted markers.
pub(crate) fn integration_token() -> String {
    // 128 bits from the OS CSPRNG: the token gates which OSC 133 markers the
    // block layer trusts, so it must not be predictable from time or PID.
    let mut bytes = [0_u8; 16];
    getrandom::fill(&mut bytes).expect("operating-system randomness is available");
    bytes
        .iter()
        .fold(String::with_capacity(32), |mut token, byte| {
            use std::fmt::Write as _;
            let _ = write!(token, "{byte:02x}");
            token
        })
}

#[cfg(test)]
mod tests {
    use super::integration_token;

    #[test]
    fn integration_tokens_are_opaque_hex_and_distinct() {
        let first = integration_token();
        let second = integration_token();

        assert_eq!(first.len(), 32);
        assert!(first.bytes().all(|byte| byte.is_ascii_hexdigit()));
        assert_ne!(first, second);
    }
}
