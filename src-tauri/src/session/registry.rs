//! A driver owns its execution environment. The registry owns the terminal,
//! events, cancellation and the lifetime of the ID exposed to the UI.
use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use tokio::sync::{Mutex, mpsc, watch};

use super::{ManagerError, SessionError, SessionEvent, SessionStatus, send_event, send_status};
use crate::engine::actor::{TerminalActor, TerminalHandle};

const SESSION_EVENT_CAPACITY: usize = 64;

pub(crate) trait Driver: Send + 'static {
    fn run(self, io: &mut SessionIo) -> impl Future<Output = Result<(), SessionError>> + Send;
}

pub(crate) struct SessionIo {
    pub terminal: TerminalActor,
    pub events: mpsc::Sender<SessionEvent>,
    pub cancel: watch::Receiver<bool>,
}

#[derive(Debug, Clone)]
pub(crate) struct Entry<A> {
    pub terminal: TerminalHandle,
    pub cancel: watch::Sender<bool>,
    pub access: A,
}

#[derive(Debug, Clone, Default)]
pub(crate) struct Registry<A> {
    entries: Arc<Mutex<HashMap<u64, Entry<A>>>>,
    next_id: Arc<AtomicU64>,
}

impl<A: Clone + Send + 'static> Registry<A> {
    pub async fn start(
        &self,
        terminal: TerminalActor,
        access: A,
        driver: impl Driver,
    ) -> (u64, mpsc::Receiver<SessionEvent>) {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let (events, receiver) = mpsc::channel(SESSION_EVENT_CAPACITY);
        let (cancel, cancelled) = watch::channel(false);
        self.entries.lock().await.insert(
            id,
            Entry {
                terminal: terminal.handle(),
                cancel,
                access,
            },
        );
        let entries = self.entries.clone();
        tokio::spawn(async move {
            let mut io = SessionIo {
                terminal,
                events,
                cancel: cancelled,
            };
            if send_status(&io.events, SessionStatus::Connecting)
                .await
                .is_ok()
                && let Err(error) = driver.run(&mut io).await
            {
                let _ = send_event(
                    &io.events,
                    SessionEvent::Error {
                        message: error.to_string(),
                    },
                )
                .await;
            }
            let _ = send_status(&io.events, SessionStatus::Disconnected).await;
            let _ = io.terminal.close().await;
            entries.lock().await.remove(&id);
        });
        (id, receiver)
    }

    pub async fn entry(&self, id: u64) -> Result<Entry<A>, ManagerError> {
        self.entries
            .lock()
            .await
            .get(&id)
            .cloned()
            .ok_or_else(|| ManagerError::new(format!("unknown session {id}")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::actor::TerminalEvent;
    use crate::session::{SessionManager, cancellation, display_error};
    use crate::ssh::known_hosts::KnownHosts;
    use std::time::Duration;

    struct Inspect(mpsc::Sender<TerminalEvent>);

    impl Driver for Inspect {
        async fn run(self, io: &mut SessionIo) -> Result<(), SessionError> {
            send_status(&io.events, SessionStatus::Connected).await?;
            loop {
                tokio::select! {
                    _ = cancellation(&mut io.cancel) => return Ok(()),
                    event = io.terminal.next_event() => match event {
                        Some(event @ (TerminalEvent::TransportWrite(_) | TerminalEvent::WindowChange { .. })) =>
                            self.0.send(event).await.map_err(display_error)?,
                        Some(_) => (),
                        None => return Err(SessionError::new("terminal closed")),
                    },
                }
            }
        }
    }

    struct Fails;

    impl Driver for Fails {
        async fn run(self, _: &mut SessionIo) -> Result<(), SessionError> {
            Err(SessionError::new("launch failed"))
        }
    }

    #[tokio::test]
    async fn independent_drivers_share_controls_without_ssh_privileges() {
        tokio::time::timeout(Duration::from_secs(5), async {
            let manager = SessionManager::new(KnownHosts::default(), None);
            let (send, mut writes) = mpsc::channel(4);
            let (id, mut events) = manager
                .sessions
                .start(
                    TerminalActor::spawn(80, 24, 0).unwrap(),
                    None,
                    Inspect(send),
                )
                .await;
            let (failed, mut failure) = manager
                .sessions
                .start(TerminalActor::spawn(40, 10, 0).unwrap(), None, Fails)
                .await;
            assert_ne!(id, failed);
            assert!(matches!(
                failure.recv().await,
                Some(SessionEvent::Status {
                    status: SessionStatus::Connecting
                })
            ));
            assert_eq!(
                failure.recv().await,
                Some(SessionEvent::Error {
                    message: "launch failed".into()
                })
            );
            assert!(matches!(
                failure.recv().await,
                Some(SessionEvent::Status {
                    status: SessionStatus::Disconnected
                })
            ));
            assert!(failure.recv().await.is_none());
            assert!(manager.frame(failed).await.is_err());
            assert!(manager.connected(id).await.is_err());
            assert!(manager.decide_host_key(id, true).await.is_err());
            manager.text(id, "a".into()).await.unwrap();
            manager.text(id, "b".into()).await.unwrap();
            manager.resize(id, 12, 40, 8, 16).await.unwrap();
            for byte in b"ab" {
                assert_eq!(
                    writes.recv().await,
                    Some(TerminalEvent::TransportWrite(vec![*byte]))
                );
            }
            assert_eq!(
                writes.recv().await,
                Some(TerminalEvent::WindowChange {
                    rows: 12,
                    cols: 40,
                    pixel_width: 320,
                    pixel_height: 192,
                })
            );
            manager.disconnect(id).await.unwrap();
            let mut statuses = Vec::new();
            while let Some(SessionEvent::Status { status }) = events.recv().await {
                statuses.push(status);
            }
            assert_eq!(
                statuses,
                [
                    SessionStatus::Connecting,
                    SessionStatus::Connected,
                    SessionStatus::Disconnected
                ]
            );
            assert!(manager.text(id, "c".into()).await.is_err());
        })
        .await
        .expect("driver test deadline");
    }
}
