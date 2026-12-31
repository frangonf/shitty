use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use tokio::sync::{mpsc, oneshot, watch};

use crate::blocks::ShittyUiSnapshot;
use crate::engine::actor::{ActorError, TerminalActor, TerminalHandle};
use crate::engine::ghostty::{KeyInput, MouseInput, ViewportScroll};
use crate::engine::snapshot::MAX_DIM;
use crate::ssh::known_hosts::{HostKeyBroker, HostKeyPrompt, KnownHosts};
use crate::ssh::session::{
    Authentication, ConnectOptions, DeferredAuthentication, SavedKeyUnlock, SessionError,
    SessionEvent, Transport, run_session,
};

const SESSION_EVENT_CAPACITY: usize = 64;
const HOST_PROMPT_CAPACITY: usize = 1;
const MAX_TEXT_BYTES: usize = 64 * 1024;
const MAX_PASTE_BYTES: usize = 1024 * 1024;
const MAX_CELL_PIXELS: u32 = 16 * 1024;
const MAX_SCROLL_DELTA: u32 = 10_000;

#[derive(Debug, Clone)]
struct SessionEntry {
    transport: Transport,
    terminal: TerminalHandle,
    connected: Arc<std::sync::OnceLock<super::session::ConnectedHost>>,
    cancel: watch::Sender<bool>,
    host_key_decision: Arc<tokio::sync::Mutex<Option<oneshot::Sender<bool>>>>,
}

impl SessionEntry {
    fn check_input(&self, text: &str) -> Result<(), ManagerError> {
        if self.transport == Transport::Mosh && text.len() > 16 * 1024 {
            return Err(ManagerError::new("Send at most 16 KiB at a time in Mosh."));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManagerError(String);

impl ManagerError {
    fn new(message: impl Into<String>) -> Self {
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
    sessions: Arc<tokio::sync::Mutex<HashMap<u64, SessionEntry>>>,
    known_hosts: Arc<Mutex<KnownHosts>>,
    known_hosts_path: Option<Arc<PathBuf>>,
    next_id: Arc<AtomicU64>,
}

impl SessionManager {
    #[must_use]
    pub fn new(known_hosts: KnownHosts, known_hosts_path: Option<PathBuf>) -> Self {
        Self {
            sessions: Arc::new(tokio::sync::Mutex::new(HashMap::new())),
            known_hosts: Arc::new(Mutex::new(known_hosts)),
            known_hosts_path: known_hosts_path.map(Arc::new),
            next_id: Arc::new(AtomicU64::new(1)),
        }
    }

    pub async fn connect(
        &self,
        options: ConnectOptions,
        unlock: Option<SavedKeyUnlock>,
    ) -> Result<(u64, mpsc::Receiver<SessionEvent>), ManagerError> {
        self.connect_workspace(options, unlock, None, Transport::Ssh)
            .await
    }
    pub(crate) async fn connect_workspace(
        &self,
        mut options: ConnectOptions,
        unlock: Option<SavedKeyUnlock>,
        workspace: Option<String>,
        transport: Transport,
    ) -> Result<(u64, mpsc::Receiver<SessionEvent>), ManagerError> {
        options.validate()?;
        let authentication = if matches!(options.authentication, Authentication::SavedKey { .. }) {
            let unlock = unlock
                .ok_or_else(|| ManagerError::new("Saved keys are unavailable on this device."))?;
            let saved = std::mem::replace(&mut options.authentication, Authentication::Deferred);
            let destination = options.destination();
            let deferred: DeferredAuthentication = Box::pin(async move {
                crate::key_store::resolve_authentication(saved, |id| unlock(id, destination)).await
            });
            Some(deferred)
        } else {
            None
        };
        self.connect_deferred(options, authentication, workspace, transport)
            .await
    }

    pub(crate) async fn connect_deferred(
        &self,
        options: ConnectOptions,
        authentication: Option<DeferredAuthentication>,
        workspace: Option<String>,
        transport: Transport,
    ) -> Result<(u64, mpsc::Receiver<SessionEvent>), ManagerError> {
        options.validate()?;
        if transport == Transport::Mosh && workspace.is_some() {
            return Err(ManagerError::new("Choose either Mosh or a zmx workspace."));
        }
        if workspace
            .as_deref()
            .is_some_and(|name| !valid_workspace(name))
        {
            return Err(ManagerError::new(
                "Choose a workspace name of 1–48 letters, digits, hyphens or underscores, starting with a letter or digit.",
            ));
        }
        if matches!(options.authentication, Authentication::Deferred) != authentication.is_some() {
            return Err(ManagerError::new("Saved credentials are unavailable."));
        }
        let integration_token = integration_token();
        let terminal = TerminalActor::spawn_with_token(
            options.cols,
            options.rows,
            10_000,
            integration_token.clone(),
        )?;
        let terminal_handle = terminal.handle();
        let (session_events, event_receiver) = mpsc::channel(SESSION_EVENT_CAPACITY);
        let (host_prompts, prompt_receiver) = mpsc::channel(HOST_PROMPT_CAPACITY);
        let mut broker = HostKeyBroker::new(Arc::clone(&self.known_hosts), host_prompts);
        if let Some(path) = &self.known_hosts_path {
            broker = broker.with_persistence_path(Arc::clone(path));
        }
        let (cancel, cancel_receiver) = watch::channel(false);
        let host_key_decision = Arc::new(tokio::sync::Mutex::new(None));
        let session_id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let connected = Arc::new(std::sync::OnceLock::new());
        self.sessions.lock().await.insert(
            session_id,
            SessionEntry {
                transport,
                terminal: terminal_handle,
                connected: connected.clone(),
                cancel,
                host_key_decision: Arc::clone(&host_key_decision),
            },
        );

        let sessions = Arc::clone(&self.sessions);
        tokio::spawn(async move {
            let prompt_events = session_events.clone();
            let prompt_task = tokio::spawn(forward_host_prompts(
                prompt_receiver,
                prompt_events,
                host_key_decision,
            ));
            let _ = run_session(
                options,
                terminal,
                broker,
                session_events,
                cancel_receiver,
                super::session::Launch {
                    transport,
                    workspace,
                    token: integration_token,
                    authentication,
                    connected,
                },
            )
            .await;
            prompt_task.abort();
            sessions.lock().await.remove(&session_id);
        });
        Ok((session_id, event_receiver))
    }

    pub(crate) async fn connected(
        &self,
        id: u64,
    ) -> Result<Arc<std::sync::OnceLock<super::session::ConnectedHost>>, String> {
        let entry = self.entry(id).await.map_err(|_| "Connection ended.")?;
        if *entry.cancel.borrow() || entry.connected.get().is_none() {
            return Err("Session unavailable.".into());
        }
        Ok(entry.connected)
    }

    pub async fn frame(&self, session_id: u64) -> Result<Vec<u8>, ManagerError> {
        self.entry(session_id)
            .await?
            .terminal
            .frame()
            .await
            .map_err(Into::into)
    }

    pub async fn ui_update(
        &self,
        session_id: u64,
        after: Option<u64>,
    ) -> Result<crate::blocks::SemanticUpdate, ManagerError> {
        self.entry(session_id)
            .await?
            .terminal
            .semantic_update(after)
            .await
            .map_err(Into::into)
    }

    pub async fn ui_snapshot(&self, session_id: u64) -> Result<ShittyUiSnapshot, ManagerError> {
        self.entry(session_id)
            .await?
            .terminal
            .semantic_snapshot()
            .await
            .map_err(Into::into)
    }

    pub async fn key(&self, session_id: u64, input: KeyInput) -> Result<(), ManagerError> {
        self.entry(session_id)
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
        let entry = self.entry(session_id).await?;
        entry.check_input(&text)?;
        entry.terminal.text(text).await.map_err(Into::into)
    }

    pub async fn paste(&self, session_id: u64, text: String) -> Result<(), ManagerError> {
        if text.len() > MAX_PASTE_BYTES {
            return Err(ManagerError::new("paste is too large"));
        }
        let entry = self.entry(session_id).await?;
        entry.check_input(&text)?;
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
        self.entry(session_id)
            .await?
            .terminal
            .reuse_command(text, clear_draft)
            .await
            .map_err(Into::into)
    }

    pub async fn focus(&self, session_id: u64, focused: bool) -> Result<(), ManagerError> {
        self.entry(session_id)
            .await?
            .terminal
            .focus(focused)
            .await
            .map_err(Into::into)
    }

    pub async fn scroll(&self, session_id: u64, delta_rows: i32) -> Result<(), ManagerError> {
        if delta_rows.unsigned_abs() > MAX_SCROLL_DELTA {
            return Err(ManagerError::new("terminal scroll delta is too large"));
        }
        self.entry(session_id)
            .await?
            .terminal
            .scroll(ViewportScroll::Delta(delta_rows))
            .await
            .map_err(Into::into)
    }

    pub async fn scroll_to_bottom(&self, session_id: u64) -> Result<(), ManagerError> {
        self.entry(session_id)
            .await?
            .terminal
            .scroll(ViewportScroll::Bottom)
            .await
            .map_err(Into::into)
    }

    pub async fn mouse(&self, session_id: u64, input: MouseInput) -> Result<(), ManagerError> {
        self.entry(session_id)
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
        if rows == 0
            || cols == 0
            || rows > MAX_DIM
            || cols > MAX_DIM
            || cell_width == 0
            || cell_height == 0
            || cell_width > MAX_CELL_PIXELS
            || cell_height > MAX_CELL_PIXELS
        {
            return Err(ManagerError::new("invalid terminal dimensions"));
        }
        self.entry(session_id)
            .await?
            .terminal
            .resize(rows, cols, cell_width, cell_height)
            .await
            .map_err(Into::into)
    }

    pub async fn decide_host_key(&self, session_id: u64, accept: bool) -> Result<(), ManagerError> {
        let entry = self.entry(session_id).await?;
        let decision = entry
            .host_key_decision
            .lock()
            .await
            .take()
            .ok_or_else(|| ManagerError::new("session has no pending host-key decision"))?;
        decision
            .send(accept)
            .map_err(|_| ManagerError::new("host-key prompt is no longer active"))
    }

    pub async fn disconnect(&self, session_id: u64) -> Result<(), ManagerError> {
        let entry = self.entry(session_id).await?;
        entry
            .cancel
            .send(true)
            .map_err(|_| ManagerError::new("session is already disconnected"))?;
        // Release listeners even if the terminal is blocked on SSH or IPC.
        if let Some(host) = entry.connected.get() {
            host.forwards.shutdown().await;
        }
        Ok(())
    }

    async fn entry(&self, session_id: u64) -> Result<SessionEntry, ManagerError> {
        self.sessions
            .lock()
            .await
            .get(&session_id)
            .cloned()
            .ok_or_else(|| ManagerError::new(format!("unknown session {session_id}")))
    }
}

async fn forward_host_prompts(
    mut prompts: mpsc::Receiver<HostKeyPrompt>,
    events: mpsc::Sender<SessionEvent>,
    decision_slot: Arc<tokio::sync::Mutex<Option<oneshot::Sender<bool>>>>,
) {
    while let Some(prompt) = prompts.recv().await {
        let HostKeyPrompt {
            host,
            port,
            algorithm,
            fingerprint,
            previous_fingerprint,
            decision,
        } = prompt;
        if let Some(previous) = decision_slot.lock().await.replace(decision) {
            let _ = previous.send(false);
        }
        if events
            .send(SessionEvent::HostKeyPrompt {
                host,
                port,
                algorithm,
                fingerprint,
                previous_fingerprint,
            })
            .await
            .is_err()
        {
            if let Some(decision) = decision_slot.lock().await.take() {
                let _ = decision.send(false);
            }
            break;
        }
    }
}

fn valid_workspace(name: &str) -> bool {
    name.len() <= 48
        && name
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

#[tauri::command]
pub async fn terminate_workspace(
    session_id: u64,
    confirmed_name: String,
    manager: tauri::State<'_, SessionManager>,
) -> Result<(), String> {
    let info = manager.connected(session_id).await?;
    let host = info.get().ok_or("Connection ended.")?;
    if !valid_workspace(&confirmed_name) || host.workspace.as_deref() != Some(&confirmed_name) {
        return Err("Workspace name did not match.".into());
    }
    let mut channel = host.channel().await?;
    tokio::time::timeout(std::time::Duration::from_secs(10), async {
        channel
            .exec(true, format!("zmx kill {confirmed_name}"))
            .await
            .map_err(|_| "Termination request failed.")?;
        while let Some(message) = channel.wait().await {
            match message {
                russh::ChannelMsg::ExitStatus { exit_status: 0 } => return Ok(()),
                russh::ChannelMsg::ExitStatus { .. }
                | russh::ChannelMsg::Failure
                | russh::ChannelMsg::Close => break,
                _ => {}
            }
        }
        Err("Termination was not confirmed.".to_owned())
    })
    .await
    .map_err(|_| "Termination timed out.")?
}

#[test]
fn workspace_names_are_single_non_option_arguments() {
    for bad in [
        "",
        "--help",
        "demo;ls",
        "$(id)",
        "x y",
        "a/b",
        "a\nb",
        &"x".repeat(49),
    ] {
        assert!(!valid_workspace(bad));
    }
    assert!(valid_workspace("dev_1-work"));
}

/// Opaque per-session tag attached to the shell integration's OSC 133
/// markers. Programs that render their own untagged zones stay out of the
/// block layer. It must be unguessable and is kept out of the remote
/// environment, so programs run in the session cannot forge trusted markers.
fn integration_token() -> String {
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
