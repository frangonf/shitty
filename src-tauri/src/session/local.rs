//! A PTY exchanges terminal bytes and window changes. It never needs a
//! host, credentials, or an SSH connection.
use std::io;
use std::time::Duration;

use bytes::Bytes;
use tokio::sync::mpsc;

use super::{
    Driver, Grid, ManagerError, SessionError, SessionEvent, SessionIo, SessionManager,
    SessionStatus, cancellation, display_error, forward_event, integration_token, send_event,
    send_status,
};
use crate::engine::actor::{TerminalActor, TerminalEvent};

mod desktop;
pub(crate) use desktop::Desktop;

impl SessionManager {
    pub(crate) async fn start_local(
        &self,
        grid: Grid,
        driver: impl Driver,
    ) -> Result<(u64, mpsc::Receiver<SessionEvent>), ManagerError> {
        grid.validate()?;
        // Never export this tag to the shell. Local programs cannot opt
        // themselves into the preview by printing untagged OSC markers.
        let terminal =
            TerminalActor::spawn_with_token(grid.cols, grid.rows, 10_000, integration_token())?;
        terminal
            .resize(grid.rows, grid.cols, grid.cell_width, grid.cell_height)
            .await?;
        Ok(self.sessions.start(terminal, None, driver).await)
    }
}

pub(super) trait Pty: Sync {
    fn read(&self) -> impl Future<Output = io::Result<Option<Bytes>>> + Send;
    fn write(&self, event: TerminalEvent) -> impl Future<Output = io::Result<()>> + Send;
}

async fn relay(io: &mut SessionIo, pty: &impl Pty) -> Result<(), SessionError> {
    send_event(
        &io.events,
        SessionEvent::ShittyUiAvailable { available: false },
    )
    .await?;
    send_status(&io.events, SessionStatus::Connected).await?;

    // Drain output during large pastes. Awaiting a full PTY write before
    // reading an echo can deadlock both sides of the terminal.
    let (send, mut input) = mpsc::channel(16);
    let writer = async {
        while let Some(event) = input.recv().await {
            pty.write(event)
                .await
                .map_err(|_| SessionError::new("Could not write to the local terminal."))?;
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
                                tokio::time::timeout(Duration::from_secs(10), send.send(event))
                                    .await.map_err(|_| SessionError::new("Local terminal stopped reading input."))?
                                    .map_err(|_| SessionError::new("Local terminal closed."))?;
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
