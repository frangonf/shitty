//! Dedicated-thread owner for Ghostty's `!Send + !Sync` handles.

use std::thread::JoinHandle;
use std::time::Duration;

use bytes::Bytes;
use tokio::sync::{mpsc, oneshot};

use crate::blocks::ShittyUiSnapshot;

use super::display::TerminalDisplay;
use super::ghostty::{
    EngineEffect, GhosttyEngine, KeyAction, KeyCode, KeyInput, KeyModifiers, MouseInput,
    ViewportScroll,
};

const COMMAND_CAPACITY: usize = 64;
const EVENT_CAPACITY: usize = 64;
const RENDER_HOLD_TIMEOUT: Duration = Duration::from_millis(250);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TerminalEvent {
    FrameReady,
    /// Payload-free, coalesced notice that the semantic snapshot changed.
    /// The frontend pulls the latest state; at most one notice is in flight.
    ShittyUiRevision,
    TransportWrite(Vec<u8>),
    WindowChange {
        rows: u16,
        cols: u16,
        pixel_width: u32,
        pixel_height: u32,
    },
    Bell,
    Title(String),
    WorkingDirectory(String),
    ClipboardDenied,
    LongCommandFinished,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActorError(String);

impl ActorError {
    fn new(message: impl Into<String>) -> Self {
        Self(message.into())
    }
}

impl std::fmt::Display for ActorError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl std::error::Error for ActorError {}

type Reply<T> = oneshot::Sender<Result<T, ActorError>>;

enum TerminalCommand {
    Feed(Bytes),
    RenderHoldTimeout,
    AnimationDue,
    Graphics(bool, Option<(u32, u32)>, Reply<()>),
    Image(u32, u64, Reply<Bytes>),
    Key(KeyInput, Reply<()>),
    Text(String, Reply<()>),
    Paste(String, Reply<()>),
    ReuseCommand(String, bool, Reply<()>),
    Focus(bool, Reply<()>),
    Display(TerminalDisplay, Reply<()>),
    Mouse(MouseInput, Reply<()>),
    Scroll(ViewportScroll, Reply<()>),
    Resize {
        rows: u16,
        cols: u16,
        cell_width: u32,
        cell_height: u32,
        reply: Reply<()>,
    },
    Frame(Reply<Vec<u8>>),
    Semantic(Option<u64>, Reply<crate::blocks::SemanticUpdate>),
    Shutdown(oneshot::Sender<()>),
}

#[derive(Clone)]
pub struct TerminalHandle {
    commands: mpsc::Sender<TerminalCommand>,
}

impl std::fmt::Debug for TerminalHandle {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("TerminalHandle")
            .finish_non_exhaustive()
    }
}

/// Initial client state needed before the first byte from the PTY.
pub struct SessionTerminal {
    pub token: String,
    pub cell_width: u32,
    pub cell_height: u32,
    pub display: TerminalDisplay,
}

pub struct TerminalActor {
    handle: TerminalHandle,
    events: mpsc::Receiver<TerminalEvent>,
    thread: Option<JoinHandle<()>>,
}

impl std::fmt::Debug for TerminalActor {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("TerminalActor")
            .finish_non_exhaustive()
    }
}

impl TerminalActor {
    pub fn spawn(cols: u16, rows: u16, max_scrollback: usize) -> Result<Self, ActorError> {
        Self::launch(cols, rows, max_scrollback, None)
    }

    /// Spawns a terminal whose semantic observer only trusts OSC 133 markers
    /// tagged with the session's integration token.
    pub fn spawn_with_token(
        cols: u16,
        rows: u16,
        max_scrollback: usize,
        session: SessionTerminal,
    ) -> Result<Self, ActorError> {
        Self::launch(cols, rows, max_scrollback, Some(session))
    }

    fn launch(
        cols: u16,
        rows: u16,
        max_scrollback: usize,
        session: Option<SessionTerminal>,
    ) -> Result<Self, ActorError> {
        let (command_tx, command_rx) = mpsc::channel(COMMAND_CAPACITY);
        let (event_tx, event_rx) = mpsc::channel(EVENT_CAPACITY);
        let (ready_tx, ready_rx) = std::sync::mpsc::sync_channel(1);
        let thread = std::thread::Builder::new()
            .name("shitty-terminal".to_owned())
            .spawn(move || {
                let engine = match session {
                    Some(session) => {
                        GhosttyEngine::with_token(cols, rows, max_scrollback, session.token)
                            .and_then(|mut engine| {
                                // Match the initial PTY request before the first remote byte.
                                engine.resize(
                                    rows,
                                    cols,
                                    session.cell_width,
                                    session.cell_height,
                                )?;
                                engine.set_display(session.display)?;
                                Ok(engine)
                            })
                    }
                    None => GhosttyEngine::new(cols, rows, max_scrollback),
                }
                .map_err(|error| ActorError::new(error.to_string()))
                .and_then(|engine| {
                    tokio::runtime::Builder::new_current_thread()
                        .enable_time()
                        .build()
                        .map(|timer| (engine, timer))
                        .map_err(|error| ActorError::new(error.to_string()))
                });
                match engine {
                    Ok((engine, timer)) => {
                        let _ = ready_tx.send(Ok(()));
                        run(engine, command_rx, event_tx, timer);
                    }
                    Err(error) => {
                        let _ = ready_tx.send(Err(error));
                    }
                }
            })
            .map_err(|error| ActorError::new(error.to_string()))?;
        ready_rx
            .recv()
            .map_err(|_| ActorError::new("terminal thread stopped during startup"))??;
        Ok(Self {
            handle: TerminalHandle {
                commands: command_tx,
            },
            events: event_rx,
            thread: Some(thread),
        })
    }

    #[must_use]
    pub fn handle(&self) -> TerminalHandle {
        self.handle.clone()
    }

    pub async fn feed(&self, bytes: Bytes) -> Result<(), ActorError> {
        self.handle.feed(bytes).await
    }

    pub async fn key(&self, input: KeyInput) -> Result<(), ActorError> {
        self.handle.key(input).await
    }

    pub async fn text(&self, text: String) -> Result<(), ActorError> {
        self.handle.text(text).await
    }

    pub async fn paste(&self, text: String) -> Result<(), ActorError> {
        self.handle.paste(text).await
    }

    pub async fn reuse_command(&self, text: String, clear_draft: bool) -> Result<(), ActorError> {
        self.handle.reuse_command(text, clear_draft).await
    }

    pub async fn focus(&self, focused: bool) -> Result<(), ActorError> {
        self.handle.focus(focused).await
    }

    pub async fn mouse(&self, input: MouseInput) -> Result<(), ActorError> {
        self.handle.mouse(input).await
    }

    pub async fn scroll(&self, scroll: ViewportScroll) -> Result<(), ActorError> {
        self.handle.scroll(scroll).await
    }

    pub async fn resize(
        &self,
        rows: u16,
        cols: u16,
        cell_width: u32,
        cell_height: u32,
    ) -> Result<(), ActorError> {
        self.handle
            .resize(rows, cols, cell_width, cell_height)
            .await
    }

    pub async fn frame(&self) -> Result<Vec<u8>, ActorError> {
        self.handle.frame().await
    }

    pub async fn semantic_snapshot(&self) -> Result<ShittyUiSnapshot, ActorError> {
        self.handle.semantic_snapshot().await
    }

    pub async fn next_event(&mut self) -> Option<TerminalEvent> {
        self.events.recv().await
    }

    /// Keep draining effects while the command queue is full. A completed
    /// feed returns None. Cancellation leaves the pending chunk untouched.
    pub(crate) async fn next_event_or_feed(
        &mut self,
        pending: &mut Option<Bytes>,
    ) -> Result<Option<TerminalEvent>, ActorError> {
        tokio::select! {
            event = self.events.recv() => event.map(Some)
                .ok_or_else(|| ActorError::new("terminal event stream closed")),
            permit = self.handle.commands.reserve(), if pending.is_some() => {
                let permit = permit.map_err(|_| ActorError::new("terminal actor is closed"))?;
                permit.send(TerminalCommand::Feed(pending.take().expect("pending feed")));
                Ok(None)
            }
        }
    }

    pub async fn close(mut self) -> Result<(), ActorError> {
        let handle = self.handle.clone();
        let shutdown = handle.shutdown();
        tokio::pin!(shutdown);
        loop {
            tokio::select! {
                result = &mut shutdown => {
                    result?;
                    break;
                }
                event = self.events.recv() => {
                    if event.is_none() {
                        shutdown.await?;
                        break;
                    }
                }
            }
        }
        if let Some(thread) = self.thread.take() {
            thread
                .join()
                .map_err(|_| ActorError::new("terminal thread panicked"))?;
        }
        Ok(())
    }
}

impl TerminalHandle {
    pub async fn feed(&self, bytes: Bytes) -> Result<(), ActorError> {
        self.send(TerminalCommand::Feed(bytes)).await
    }

    pub async fn key(&self, input: KeyInput) -> Result<(), ActorError> {
        let (reply, receive) = oneshot::channel();
        self.send(TerminalCommand::Key(input, reply)).await?;
        receive_reply(receive).await
    }

    pub async fn text(&self, text: String) -> Result<(), ActorError> {
        let (reply, receive) = oneshot::channel();
        self.send(TerminalCommand::Text(text, reply)).await?;
        receive_reply(receive).await
    }

    pub async fn paste(&self, text: String) -> Result<(), ActorError> {
        let (reply, receive) = oneshot::channel();
        self.send(TerminalCommand::Paste(text, reply)).await?;
        receive_reply(receive).await
    }

    pub async fn reuse_command(&self, text: String, clear_draft: bool) -> Result<(), ActorError> {
        let (reply, receive) = oneshot::channel();
        self.send(TerminalCommand::ReuseCommand(text, clear_draft, reply))
            .await?;
        receive_reply(receive).await
    }

    pub async fn focus(&self, focused: bool) -> Result<(), ActorError> {
        let (reply, receive) = oneshot::channel();
        self.send(TerminalCommand::Focus(focused, reply)).await?;
        receive_reply(receive).await
    }

    pub async fn display(&self, display: TerminalDisplay) -> Result<(), ActorError> {
        let (reply, receive) = oneshot::channel();
        self.send(TerminalCommand::Display(display, reply)).await?;
        receive_reply(receive).await
    }

    pub async fn mouse(&self, input: MouseInput) -> Result<(), ActorError> {
        let (reply, receive) = oneshot::channel();
        self.send(TerminalCommand::Mouse(input, reply)).await?;
        receive_reply(receive).await
    }

    pub async fn scroll(&self, scroll: ViewportScroll) -> Result<(), ActorError> {
        let (reply, receive) = oneshot::channel();
        self.send(TerminalCommand::Scroll(scroll, reply)).await?;
        receive_reply(receive).await
    }

    pub async fn resize(
        &self,
        rows: u16,
        cols: u16,
        cell_width: u32,
        cell_height: u32,
    ) -> Result<(), ActorError> {
        let (reply, receive) = oneshot::channel();
        self.send(TerminalCommand::Resize {
            rows,
            cols,
            cell_width,
            cell_height,
            reply,
        })
        .await?;
        receive_reply(receive).await
    }

    pub async fn frame(&self) -> Result<Vec<u8>, ActorError> {
        let (reply, receive) = oneshot::channel();
        self.send(TerminalCommand::Frame(reply)).await?;
        receive_reply(receive).await
    }

    /// Apply initial pixels before any SSH bytes, or change support live.
    pub async fn graphics(
        &self,
        enabled: bool,
        initial_cells: Option<(u32, u32)>,
    ) -> Result<(), ActorError> {
        let (reply, receive) = oneshot::channel();
        self.send(TerminalCommand::Graphics(enabled, initial_cells, reply))
            .await?;
        receive_reply(receive).await
    }

    pub async fn image(&self, id: u32, generation: u64) -> Result<Bytes, ActorError> {
        let (reply, receive) = oneshot::channel();
        self.send(TerminalCommand::Image(id, generation, reply))
            .await?;
        receive_reply(receive).await
    }

    pub async fn semantic_snapshot(&self) -> Result<ShittyUiSnapshot, ActorError> {
        Ok(self.semantic_update(None).await?.snapshot)
    }

    pub async fn semantic_update(
        &self,
        after: Option<u64>,
    ) -> Result<crate::blocks::SemanticUpdate, ActorError> {
        let (reply, receive) = oneshot::channel();
        self.send(TerminalCommand::Semantic(after, reply)).await?;
        receive_reply(receive).await
    }

    async fn shutdown(&self) -> Result<(), ActorError> {
        let (reply, receive) = oneshot::channel();
        self.send(TerminalCommand::Shutdown(reply)).await?;
        receive
            .await
            .map_err(|_| ActorError::new("terminal stopped before shutdown acknowledgement"))
    }

    async fn send(&self, command: TerminalCommand) -> Result<(), ActorError> {
        self.commands
            .send(command)
            .await
            .map_err(|_| ActorError::new("terminal actor is closed"))
    }
}

impl Drop for TerminalActor {
    fn drop(&mut self) {
        let (reply, _receive) = oneshot::channel();
        let _ = self
            .handle
            .commands
            .try_send(TerminalCommand::Shutdown(reply));
    }
}

async fn receive_reply<T>(
    receive: oneshot::Receiver<Result<T, ActorError>>,
) -> Result<T, ActorError> {
    receive
        .await
        .map_err(|_| ActorError::new("terminal actor dropped a reply"))?
}

fn run(
    mut engine: GhosttyEngine,
    mut commands: mpsc::Receiver<TerminalCommand>,
    events: mpsc::Sender<TerminalEvent>,
    timer: tokio::runtime::Runtime,
) {
    let mut frame_notified = false;
    let mut frame_waiters: Vec<Reply<Vec<u8>>> = Vec::new();
    let mut ui_notified = false;
    let mut ui_revision = engine.semantic_revision();
    loop {
        // A synchronized redraw takes precedence. An unpulled notification
        // disarms animation timers until this client asks for another frame.
        let deadline = match engine.render_hold_started() {
            Some(started) => Some((
                started + RENDER_HOLD_TIMEOUT,
                TerminalCommand::RenderHoldTimeout,
            )),
            None if !frame_notified => engine
                .animation_deadline
                .map(|when| (when, TerminalCommand::AnimationDue)),
            None => None,
        };
        let command = match deadline {
            Some((when, due)) if when <= std::time::Instant::now() => Some(due),
            Some((when, due)) => timer
                .block_on(async { tokio::time::timeout_at(when.into(), commands.recv()).await })
                .unwrap_or(Some(due)),
            None => commands.blocking_recv(),
        };
        let Some(command) = command else { break };
        frame_waiters.retain(|waiter| !waiter.is_closed());
        match command {
            TerminalCommand::Feed(bytes) => {
                engine.feed(&bytes);
                emit_effects(&engine, &events);
                let next_ui_revision = engine.semantic_revision();
                if next_ui_revision != ui_revision {
                    ui_revision = next_ui_revision;
                    if !ui_notified {
                        if events
                            .blocking_send(TerminalEvent::ShittyUiRevision)
                            .is_err()
                        {
                            break;
                        }
                        ui_notified = true;
                    }
                }
                if notify_frame(
                    engine.frame_available() && frame_waiters.is_empty(),
                    &events,
                    &mut frame_notified,
                )
                .is_err()
                {
                    break;
                }
            }
            TerminalCommand::AnimationDue => {
                if notify_frame(true, &events, &mut frame_notified).is_err() {
                    break;
                }
            }
            TerminalCommand::Graphics(enabled, initial_cells, reply) => {
                let result = initial_cells
                    .map_or(Ok(()), |(width, height)| {
                        engine.initial_cell_size(width, height)
                    })
                    .and_then(|()| engine.set_graphics(enabled))
                    .map_err(|error| ActorError::new(error.to_string()))
                    .and_then(|()| {
                        // The resize can queue an in-band size report.
                        emit_effects(&engine, &events);
                        notify_frame(
                            initial_cells.is_none() && engine.frame_available(),
                            &events,
                            &mut frame_notified,
                        )
                    });
                let _ = reply.send(result);
            }
            TerminalCommand::Image(id, generation, reply) => {
                let _ = reply.send(Ok(engine.image(id, generation).unwrap_or_default()));
            }
            TerminalCommand::RenderHoldTimeout => {
                if engine.expire_render_hold().is_err()
                    || notify_frame(frame_waiters.is_empty(), &events, &mut frame_notified).is_err()
                {
                    break;
                }
            }
            TerminalCommand::Key(input, reply) => {
                let result = engine
                    .encode_key(&input)
                    .map_err(|error| ActorError::new(error.to_string()))
                    .and_then(|bytes| {
                        // Merely holding a modifier must not dismiss scrollback.
                        if !bytes.is_empty() && input.action != KeyAction::Release {
                            snap_to_live(&mut engine, &events, &mut frame_notified)?;
                        }
                        emit_write(&events, bytes)
                    });
                let _ = reply.send(result);
            }
            TerminalCommand::Text(text, reply) => {
                let result = snap_to_live(&mut engine, &events, &mut frame_notified)
                    .and_then(|()| emit_write(&events, engine.encode_text(&text)));
                let _ = reply.send(result);
            }
            TerminalCommand::Paste(text, reply) => {
                let result =
                    snap_to_live(&mut engine, &events, &mut frame_notified).and_then(|()| {
                        engine
                            .encode_paste(&text)
                            .map_err(|error| ActorError::new(error.to_string()))
                            .and_then(|bytes| emit_write(&events, bytes))
                    });
                let _ = reply.send(result);
            }
            TerminalCommand::ReuseCommand(text, clear_draft, reply) => {
                // Check and encode in the same actor turn, before clearing anything.
                // Unbracketed paste turns newlines into Enter and may execute them.
                let result = if text.contains(['\r', '\n']) {
                    Err(ActorError::new(
                        "Cannot safely reuse a multiline command. Copy it instead.",
                    ))
                } else {
                    Ok(())
                }
                .and_then(|()| {
                    let mut bytes = if clear_draft {
                        engine
                            .encode_key(&KeyInput {
                                code: KeyCode::Character('u'),
                                action: KeyAction::Press,
                                modifiers: KeyModifiers {
                                    control: true,
                                    ..KeyModifiers::default()
                                },
                                text: None,
                                unshifted: None,
                            })
                            .map_err(|error| ActorError::new(error.to_string()))?
                    } else {
                        Vec::new()
                    };
                    bytes.extend(
                        engine
                            .encode_paste(&text)
                            .map_err(|error| ActorError::new(error.to_string()))?,
                    );
                    snap_to_live(&mut engine, &events, &mut frame_notified)?;
                    emit_write(&events, bytes)
                });
                let _ = reply.send(result);
            }
            TerminalCommand::Focus(focused, reply) => {
                let result = engine
                    .encode_focus(focused)
                    .map_err(|error| ActorError::new(error.to_string()))
                    .and_then(|bytes| emit_write(&events, bytes));
                let _ = reply.send(result);
            }
            TerminalCommand::Display(display, reply) => {
                let result = engine
                    .set_display(display)
                    .map_err(|error| ActorError::new(error.to_string()))
                    .and_then(|repaint| {
                        emit_effects(&engine, &events);
                        notify_frame(
                            repaint && engine.frame_available() && frame_waiters.is_empty(),
                            &events,
                            &mut frame_notified,
                        )
                    });
                let _ = reply.send(result);
            }
            TerminalCommand::Mouse(input, reply) => {
                let result = engine
                    .encode_mouse(&input)
                    .map_err(|error| ActorError::new(error.to_string()))
                    .and_then(|bytes| emit_write(&events, bytes));
                let _ = reply.send(result);
            }
            TerminalCommand::Scroll(scroll, reply) => {
                let result = engine
                    .scroll_viewport(scroll)
                    .map_err(|error| ActorError::new(error.to_string()))
                    .and_then(|changed| notify_frame(changed, &events, &mut frame_notified));
                let _ = reply.send(result);
            }
            TerminalCommand::Resize {
                rows,
                cols,
                cell_width,
                cell_height,
                reply,
            } => {
                let result = engine
                    .resize(rows, cols, cell_width, cell_height)
                    .map_err(|error| ActorError::new(error.to_string()))
                    .and_then(|()| {
                        events
                            .blocking_send(TerminalEvent::WindowChange {
                                rows,
                                cols,
                                pixel_width: u32::from(cols).saturating_mul(cell_width),
                                pixel_height: u32::from(rows).saturating_mul(cell_height),
                            })
                            .map_err(|_| ActorError::new("terminal event receiver closed"))
                    });
                let result = result.and_then(|()| {
                    // Resize itself can generate a DEC 2048 report. An application
                    // waiting for it may never produce another byte of output.
                    emit_effects(&engine, &events);
                    notify_frame(frame_waiters.is_empty(), &events, &mut frame_notified)
                });
                let _ = reply.send(result);
            }
            TerminalCommand::Frame(reply) => {
                frame_waiters.push(reply);
            }
            TerminalCommand::Semantic(after, reply) => {
                let _ = reply.send(Ok(engine.semantic_update(after)));
                ui_notified = false;
            }
            TerminalCommand::Shutdown(reply) => {
                let _ = reply.send(());
                break;
            }
        }
        if engine.frame_available()
            && let Some(last_waiter) = frame_waiters.pop()
        {
            let result = engine
                .snapshot()
                .map(|snapshot| snapshot.encode())
                .map_err(|error| ActorError::new(error.to_string()));
            if result.is_ok() {
                frame_notified = false;
            }
            for waiter in frame_waiters.drain(..) {
                let _ = waiter.send(result.clone());
            }
            let _ = last_waiter.send(result);
        }
    }
}

fn snap_to_live(
    engine: &mut GhosttyEngine,
    events: &mpsc::Sender<TerminalEvent>,
    frame_notified: &mut bool,
) -> Result<(), ActorError> {
    engine
        .scroll_viewport(ViewportScroll::Bottom)
        .map_err(|error| ActorError::new(error.to_string()))
        .and_then(|changed| notify_frame(changed, events, frame_notified))
}

fn notify_frame(
    changed: bool,
    events: &mpsc::Sender<TerminalEvent>,
    frame_notified: &mut bool,
) -> Result<(), ActorError> {
    if changed && !*frame_notified {
        events
            .blocking_send(TerminalEvent::FrameReady)
            .map_err(|_| ActorError::new("terminal event receiver closed"))?;
        *frame_notified = true;
    }
    Ok(())
}

fn emit_write(events: &mpsc::Sender<TerminalEvent>, bytes: Vec<u8>) -> Result<(), ActorError> {
    if bytes.is_empty() {
        return Ok(());
    }
    events
        .blocking_send(TerminalEvent::TransportWrite(bytes))
        .map_err(|_| ActorError::new("terminal event receiver closed"))
}

fn emit_effects(engine: &GhosttyEngine, events: &mpsc::Sender<TerminalEvent>) {
    for effect in engine.take_effects() {
        let event = match effect {
            EngineEffect::PtyWrite(bytes) => TerminalEvent::TransportWrite(bytes),
            EngineEffect::Bell => TerminalEvent::Bell,
            EngineEffect::Title(title) => TerminalEvent::Title(title),
            EngineEffect::WorkingDirectory(path) => TerminalEvent::WorkingDirectory(path),
            EngineEffect::LongCommandFinished => TerminalEvent::LongCommandFinished,
            EngineEffect::ClipboardDenied => TerminalEvent::ClipboardDenied,
        };
        if events.blocking_send(event).is_err() {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn saturated_feed_drains_events_without_dropping_input() {
        let mut actor = TerminalActor::spawn(40, 8, 100).unwrap();
        let count = EVENT_CAPACITY + COMMAND_CAPACITY + 10;
        tokio::time::timeout(std::time::Duration::from_secs(3), async {
            // Fill the event queue and block the actor before filling its command queue.
            actor.feed(Bytes::from(vec![7; count])).await.unwrap();
            for _ in 0..COMMAND_CAPACITY {
                actor.feed(Bytes::from_static(b"x")).await.unwrap();
            }
            let mut bells = 0;
            let mut pending = Some(Bytes::from_static(b"\x07"));
            while pending.is_some() || bells < count + 1 {
                if actor.next_event_or_feed(&mut pending).await.unwrap()
                    == Some(TerminalEvent::Bell)
                {
                    bells += 1;
                }
            }
            actor.close().await.unwrap();
        })
        .await
        .expect("terminal stopped making progress");
    }
}
