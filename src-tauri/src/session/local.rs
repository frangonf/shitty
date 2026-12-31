//! A PTY exchanges terminal bytes and window changes. It never needs a
//! host, credentials, or an SSH connection.
use std::io;
use std::sync::atomic::{AtomicUsize, Ordering};

use bytes::Bytes;
use tokio::sync::mpsc;

use super::{
    Driver, Grid, ManagerError, SessionError, SessionEvent, SessionIo, SessionManager,
    SessionStatus, cancellation, display_error, forward_event, integration_token, send_event,
    send_status,
};
use crate::engine::actor::{SessionTerminal, TerminalActor, TerminalEvent};
use crate::engine::display::TerminalDisplay;

#[cfg(any(target_os = "linux", target_os = "macos"))]
mod desktop;
#[cfg(any(target_os = "linux", target_os = "macos"))]
pub(crate) use desktop::Desktop;
#[cfg(any(target_os = "android", all(test, target_os = "linux")))]
pub(crate) mod termux;

/// Input a shell may leave unread before Shitty gives up on it.
const MAX_UNREAD_INPUT: usize = 8 * 1024 * 1024;

impl SessionManager {
    pub(crate) async fn start_local(
        &self,
        grid: Grid,
        display: TerminalDisplay,
        driver: impl Driver,
    ) -> Result<(u64, mpsc::Receiver<SessionEvent>), ManagerError> {
        grid.validate()?;
        // Never export this tag to the shell. Local programs cannot opt
        // themselves into the preview by printing untagged OSC markers.
        let terminal =
            TerminalActor::spawn_with_token(
            grid.cols,
            grid.rows,
            10_000,
            SessionTerminal {
                token: integration_token(),
                cell_width: grid.cell_width,
                cell_height: grid.cell_height,
                display,
            },
        )?;
        Ok(self.sessions.start(terminal, None, driver).await)
    }
}

pub(super) trait Pty: Sync {
    fn read(&self) -> impl Future<Output = io::Result<Option<Bytes>>> + Send;
    fn write(&self, event: TerminalEvent) -> impl Future<Output = io::Result<()>> + Send;
}

fn queued_size(event: &TerminalEvent) -> usize {
    size_of::<TerminalEvent>()
        + match event {
            TerminalEvent::TransportWrite(bytes) => bytes.len(),
            _ => 0,
        }
}

async fn relay(io: &mut SessionIo, pty: &impl Pty) -> Result<(), SessionError> {
    send_event(
        &io.events,
        SessionEvent::ShittyUiAvailable { available: false },
    )
    .await?;
    send_status(&io.events, SessionStatus::Connected).await?;

    // Drain output during large pastes. Awaiting a full PTY write before
    // reading an echo can deadlock both sides of the terminal. The queue is
    // bounded by size, so a job that ignores its input never stalls output.
    let (send, mut input) = mpsc::unbounded_channel();
    let unread = AtomicUsize::new(0);
    let writer = async {
        while let Some(event) = input.recv().await {
            let size = queued_size(&event);
            pty.write(event)
                .await
                .map_err(|_| SessionError::new("Could not write to the local terminal."))?;
            unread.fetch_sub(size, Ordering::Relaxed);
        }
        Ok(())
    };
    let pump = async {
        let mut pending = None;
        loop {
            let read = pty.read();
            tokio::pin!(read);
            loop {
                tokio::select! {
                    chunk = &mut read, if pending.is_none() => {
                        let Some(bytes) = chunk.map_err(|_| SessionError::new("Local terminal closed unexpectedly."))? else {
                            return Ok(());
                        };
                        pending = Some(bytes);
                        break;
                    }
                    event = io.terminal.next_event_or_feed(&mut pending) => {
                        let Some(event) = event.map_err(display_error)? else { continue };
                        match event {
                            TerminalEvent::TransportWrite(_) | TerminalEvent::WindowChange { .. } => {
                                let size = queued_size(&event);
                                if unread.fetch_add(size, Ordering::Relaxed) + size > MAX_UNREAD_INPUT {
                                    return Err(SessionError::new("Local terminal stopped reading input."));
                                }
                                send.send(event).map_err(|_| SessionError::new("Local terminal closed."))?;
                            }
                            event => forward_event(&io.events, event).await?,
                        }
                    }
                }
            }
        }
    };
    tokio::select! {
        _ = cancellation(&mut io.cancel) => Ok(()),
        _ = io.events.closed() => Ok(()),
        result = writer => result,
        result = pump => result,
    }
}
