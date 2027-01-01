//! SSH/Mosh setup and the extra capabilities of an authenticated SSH host.
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use tokio::sync::{mpsc, oneshot};

use crate::engine::actor::TerminalActor;
use crate::session::{Driver, SessionIo};
pub use crate::session::{ManagerError, SessionManager};
use crate::ssh::known_hosts::{HostKeyBroker, HostKeyPrompt, KnownHosts};
use crate::ssh::session::{
    Authentication, ConnectOptions, ConnectedHost, DeferredAuthentication, Launch, SavedKeyUnlock,
    SessionError, SessionEvent, Transport, run_session,
};

const HOST_PROMPT_CAPACITY: usize = 1;

#[derive(Debug, Clone)]
pub(crate) struct RemoteAccess {
    transport: Transport,
    connected: Arc<OnceLock<ConnectedHost>>,
    host_key_decision: Arc<tokio::sync::Mutex<Option<oneshot::Sender<bool>>>>,
}

impl RemoteAccess {
    pub(crate) async fn shutdown(&self) {
        if let Some(host) = self.connected.get() {
            host.forwards.shutdown().await;
        }
    }

    pub(crate) fn check_input(&self, text: &str) -> Result<(), ManagerError> {
        if self.transport == Transport::Mosh && text.len() > 16 * 1024 {
            return Err(ManagerError::new("Send at most 16 KiB at a time in Mosh."));
        }
        Ok(())
    }
}

#[derive(Debug, Clone)]
pub(crate) struct SshState {
    known_hosts: Arc<Mutex<KnownHosts>>,
    known_hosts_path: Option<Arc<PathBuf>>,
}

struct RemoteSession {
    options: ConnectOptions,
    broker: HostKeyBroker,
    prompts: mpsc::Receiver<HostKeyPrompt>,
    access: RemoteAccess,
    launch: Launch,
}

impl Driver for RemoteSession {
    async fn run(mut self, io: &mut SessionIo) -> Result<(), SessionError> {
        let prompt_task = tokio::spawn(forward_host_prompts(
            self.prompts,
            io.events.clone(),
            self.access.host_key_decision.clone(),
        ));
        let result = run_session(
            &mut self.options,
            &mut io.terminal,
            self.broker,
            &io.events,
            &mut io.cancel,
            self.launch,
        )
        .await;
        self.access.shutdown().await;
        prompt_task.abort();
        result
    }
}

impl SessionManager {
    #[must_use]
    pub fn new(known_hosts: KnownHosts, known_hosts_path: Option<PathBuf>) -> Self {
        Self {
            sessions: Default::default(),
            ssh: SshState {
                known_hosts: Arc::new(Mutex::new(known_hosts)),
                known_hosts_path: known_hosts_path.map(Arc::new),
            },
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
        let (host_prompts, prompts) = mpsc::channel(HOST_PROMPT_CAPACITY);
        let mut broker = HostKeyBroker::new(Arc::clone(&self.ssh.known_hosts), host_prompts);
        if let Some(path) = &self.ssh.known_hosts_path {
            broker = broker.with_persistence_path(Arc::clone(path));
        }
        let access = RemoteAccess {
            transport,
            connected: Arc::new(OnceLock::new()),
            host_key_decision: Arc::new(tokio::sync::Mutex::new(None)),
        };
        let driver = RemoteSession {
            options,
            broker,
            prompts,
            access: access.clone(),
            launch: Launch {
                transport,
                workspace,
                token: integration_token,
                authentication,
                connected: access.connected.clone(),
            },
        };
        Ok(self.sessions.start(terminal, Some(access), driver).await)
    }

    pub(crate) async fn connected(&self, id: u64) -> Result<Arc<OnceLock<ConnectedHost>>, String> {
        let entry = self
            .sessions
            .entry(id)
            .await
            .map_err(|_| "Connection ended.")?;
        let remote = entry.access.ok_or("This session has no SSH connection.")?;
        if *entry.cancel.borrow() || remote.connected.get().is_none() {
            return Err("Session unavailable.".into());
        }
        Ok(remote.connected)
    }

    pub async fn decide_host_key(&self, session_id: u64, accept: bool) -> Result<(), ManagerError> {
        let entry = self.sessions.entry(session_id).await?;
        let decision = entry
            .access
            .ok_or_else(|| ManagerError::new("This session has no SSH connection."))?
            .host_key_decision
            .lock()
            .await
            .take()
            .ok_or_else(|| ManagerError::new("session has no pending host-key decision"))?;
        decision
            .send(accept)
            .map_err(|_| ManagerError::new("host-key prompt is no longer active"))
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
