//! Ghostty-backed terminal emulation and mode-aware input encoding.
//!
//! Ghostty handles are intentionally `!Send + !Sync`. A [`GhosttyEngine`]
//! must therefore be created, used, and dropped on its owning session thread.

use std::cell::{Cell as ValueCell, RefCell};
use std::rc::Rc;
use std::time::{Duration, Instant};

use libghostty_vt::color::Rgb;
use libghostty_vt::effect::{
    ClipboardWriteError, ConformanceLevel, DeviceAttributeFeature, DeviceAttributes, DeviceType,
    PrimaryDeviceAttributes, SecondaryDeviceAttributes, TertiaryDeviceAttributes,
};
use libghostty_vt::fmt::{Format, Formatter};
use libghostty_vt::focus::Event as GhosttyFocusEvent;
use libghostty_vt::grid_ref::{GridRef, TrackedGridRef};
use libghostty_vt::key::{
    Action as GhosttyKeyAction, Encoder as KeyEncoder, Event as GhosttyKeyEvent, Key as GhosttyKey,
    Mods as GhosttyMods,
};
use libghostty_vt::mode::Mode;
use libghostty_vt::mouse::{self, Encoder as MouseEncoder, Event as GhosttyMouseEvent};
use libghostty_vt::paste;
use libghostty_vt::point::{Coordinate as PointCoordinate, Point, Space as PointSpace};
use libghostty_vt::render::{CellIterator, Dirty, RowIterator};
use libghostty_vt::report::SizeReportSize;
use libghostty_vt::screen::{CellSemanticContent, CellWide, RowSemanticPrompt, Screen};
use libghostty_vt::style::Underline;
use libghostty_vt::terminal::{
    CursorStyle as CursorVisualStyle, ScrollViewport as GhosttyScrollViewport,
};
use libghostty_vt::{Error, RenderState, Terminal};
use unicode_segmentation::UnicodeSegmentation;

use crate::blocks::{
    BlockStore, CommandBlock, FeedItem, Integration, Phase, SNAPSHOT_VERSION, ShittyUiSnapshot,
    bounded_command, bounded_output,
};
use crate::osc::{OscObserver, SemanticEvent};

use super::display::TerminalDisplay;
use super::graphics::{self, FrameGraphics, ImageInput};
use super::snapshot::{
    Cell, CursorStyle, DEFAULT_COLOR, FLAG_BLINK, FLAG_BOLD, FLAG_DIM, FLAG_HIDDEN, FLAG_ITALIC,
    FLAG_OVERLINE, FLAG_REVERSE, FLAG_SPACER_HEAD, FLAG_SPACER_TAIL, FLAG_STRIKE, FLAG_UNDERLINE,
    FLAG_UNDERLINE_CURLY, FLAG_UNDERLINE_DASHED, FLAG_UNDERLINE_DOTTED, FLAG_UNDERLINE_DOUBLE,
    FLAG_WIDE, ROW_DIRTY, ROW_PROMPT, ROW_PROMPT_CONTINUATION, ROW_WRAP_CONTINUATION, ROW_WRAPPED,
    Snapshot,
};

const MAX_CLIPBOARD_BYTES: usize = 1024 * 1024;
const IMAGE_PLACEHOLDER: char = '\u{10eeee}';
const MAX_METADATA_BYTES: usize = 1024;
const MAX_LIVE_COMPLETION_LINES: usize = 100;
const MAX_ZLE_INPUT_LINES: usize = 4096;
const COMPLETION_TRUNCATION_LINE: &str = "… completion list truncated …";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EngineEffect {
    PtyWrite(Vec<u8>),
    Bell,
    Title(String),
    WorkingDirectory(String),
    ClipboardDenied,
    LongCommandFinished,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum KeyAction {
    Press,
    Release,
    Repeat,
    /// One accessory button click. Keep the two edges in one actor turn.
    Tap,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyModifiers {
    pub shift: bool,
    pub alt: bool,
    pub control: bool,
    pub meta: bool,
    pub caps_lock: bool,
    pub num_lock: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub enum KeyCode {
    Character(char),
    ArrowUp,
    ArrowDown,
    ArrowLeft,
    ArrowRight,
    Backspace,
    Delete,
    Enter,
    Escape,
    Tab,
    Home,
    End,
    PageUp,
    PageDown,
    Insert,
    ShiftLeft,
    ShiftRight,
    ControlLeft,
    ControlRight,
    AltLeft,
    AltRight,
    MetaLeft,
    MetaRight,
    CapsLock,
    NumLock,
    Numpad0,
    Numpad1,
    Numpad2,
    Numpad3,
    Numpad4,
    Numpad5,
    Numpad6,
    Numpad7,
    Numpad8,
    Numpad9,
    NumpadEnter,
    NumpadMultiply,
    NumpadDivide,
    NumpadDecimal,
    NumpadSubtract,
    NumpadAdd,
    NumpadEqual,
    NumpadSeparator,
    NumpadLeft,
    NumpadRight,
    NumpadUp,
    NumpadDown,
    NumpadHome,
    NumpadEnd,
    NumpadInsert,
    NumpadDelete,
    NumpadPageUp,
    NumpadPageDown,
    NumpadBegin,
    ScrollLock,
    Pause,
    PrintScreen,
    Function(u8),
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyInput {
    pub code: KeyCode,
    pub action: KeyAction,
    pub modifiers: KeyModifiers,
    pub text: Option<String>,
    pub unshifted: Option<char>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MouseAction {
    Press,
    Release,
    Motion,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MouseButton {
    Left,
    Right,
    Middle,
    Four,
    Five,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ViewportScroll {
    Bottom,
    Delta(i32),
}

#[derive(Debug, Clone, Copy, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MouseInput {
    pub action: MouseAction,
    pub button: Option<MouseButton>,
    pub x: f32,
    pub y: f32,
    pub modifiers: KeyModifiers,
    pub any_button_pressed: bool,
}

#[derive(Debug, Default)]
struct EffectQueue {
    pending: RefCell<Vec<EngineEffect>>,
    graphics_reply_bytes: ValueCell<usize>,
}

impl EffectQueue {
    fn push(&self, effect: EngineEffect) {
        self.pending.borrow_mut().push(effect);
    }

    fn write(&self, bytes: &[u8]) {
        // A flood of queries must not monopolize the bounded event channel.
        // Keep ordinary device/cursor replies ordered even after this budget.
        if bytes.starts_with(b"\x1b_G") {
            let total = self.graphics_reply_bytes.get() + bytes.len();
            if total > 4096 || self.pending.borrow().len() >= 32 {
                return;
            }
            self.graphics_reply_bytes.set(total);
        }
        self.push(EngineEffect::PtyWrite(bytes.to_vec()));
    }

    fn take(&self) -> Vec<EngineEffect> {
        self.graphics_reply_bytes.set(0);
        std::mem::take(&mut *self.pending.borrow_mut())
    }
}

#[derive(Debug)]
struct FormattedInput {
    command: String,
    cursor_offset: usize,
    completion: Vec<String>,
    completion_truncated: bool,
}

enum SemanticCapture {
    Idle,
    Input {
        starts: Vec<TrackedGridRef>,
        continuation_pending: bool,
        line_count: usize,
    },
    Executing {
        started: std::time::Instant,
        output_start: TrackedGridRef,
        command: String,
        command_truncated: bool,
        working_directory: Option<String>,
    },
}

/// Engine-owned mutable block. Its identity is reserved at the first prompt
/// and survives editing, running and completion; only the store owns completed
/// items and eviction.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct ActiveBlock {
    id: u64,
    phase: Phase,
}

struct FrameRenderer {
    render_state: RenderState<'static>,
    graphics: FrameGraphics,
    rows: RowIterator<'static>,
    cells: CellIterator<'static>,
    completed_since_pull: bool,
    buffered: Option<Result<Snapshot, Error>>,
}

pub struct GhosttyEngine {
    terminal: Terminal<'static, 'static>,
    images: ImageInput,
    image_clock: Instant,
    pub(super) animation_deadline: Option<Instant>,
    renderer: Rc<RefCell<FrameRenderer>>,
    key_encoder: KeyEncoder<'static>,
    mouse_encoder: MouseEncoder<'static>,
    effects: Rc<EffectQueue>,
    size: Rc<ValueCell<SizeReportSize>>,
    display: Rc<ValueCell<TerminalDisplay>>,
    render_hold: Rc<ValueCell<Option<Instant>>>,
    observer: OscObserver,
    capture: SemanticCapture,
    completion_requested: bool,
    active: Option<ActiveBlock>,
    blocks: BlockStore,
    semantic_revision: u64,
    integration: Integration,
    /// Grid reference marking the start of primary-screen output that has not
    /// yet been attributed to a command or a shell output item.
    shell_anchor: Option<TrackedGridRef>,
    sequence: u64,
}

impl std::fmt::Debug for GhosttyEngine {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("GhosttyEngine")
            .field("sequence", &self.sequence)
            .finish_non_exhaustive()
    }
}

impl GhosttyEngine {
    pub fn new(cols: u16, rows: u16, max_scrollback: usize) -> Result<Self, Error> {
        Self::create(cols, rows, max_scrollback, None)
    }

    /// Builds an engine whose semantic observer only trusts OSC 133 markers
    /// tagged with the session's integration token. Untagged zones rendered by
    /// programs on the primary screen (regular-mode agent TUIs) are ignored.
    pub fn with_token(
        cols: u16,
        rows: u16,
        max_scrollback: usize,
        token: String,
    ) -> Result<Self, Error> {
        Self::create(cols, rows, max_scrollback, Some(token))
    }

    fn create(
        cols: u16,
        rows: u16,
        max_scrollback: usize,
        token: Option<String>,
    ) -> Result<Self, Error> {
        graphics::install_png()?;
        let effects = Rc::new(EffectQueue::default());
        let render_hold = Rc::new(ValueCell::new(None));
        let renderer = Rc::new(RefCell::new(FrameRenderer {
            render_state: RenderState::new()?,
            graphics: FrameGraphics::new()?,
            rows: RowIterator::new()?,
            cells: CellIterator::new()?,
            completed_since_pull: false,
            buffered: None,
        }));
        let size = Rc::new(ValueCell::new(SizeReportSize {
            rows,
            columns: cols,
            cell_width: 1,
            cell_height: 1,
        }));
        let mut terminal = Terminal::new(cols, rows)?;
        let display = Rc::new(ValueCell::new(TerminalDisplay::default()));
        display.get().theme.apply(&mut terminal)?;
        graphics::configure(&mut terminal, false)?;

        terminal
            .set_scrollback_max_bytes(Some(max_scrollback))?
            .on_pty_write({
                let effects = Rc::clone(&effects);
                let display = Rc::clone(&display);
                move |_terminal, bytes| {
                    // Ghostty handles CSI ? 998 n and DEC 2033, but its C API
                    // has no visibility setter. Correct only its exact reply.
                    let reply = if bytes == TerminalDisplay::VISIBLE {
                        display.get().visibility()
                    } else {
                        bytes
                    };
                    effects.write(reply);
                }
            })?
            .on_bell({
                let effects = Rc::clone(&effects);
                move |_terminal| effects.push(EngineEffect::Bell)
            })?
            .on_title_changed({
                let effects = Rc::clone(&effects);
                move |terminal| {
                    if let Ok(title) = terminal.title()
                        && let Ok(title) = std::str::from_utf8(title)
                    {
                        effects.push(EngineEffect::Title(bounded_metadata(title)));
                    }
                }
            })?
            .on_pwd_changed({
                let effects = Rc::clone(&effects);
                move |terminal| {
                    if let Ok(path) = terminal.pwd()
                        && let Some(path) = decode_working_directory(path)
                    {
                        effects.push(EngineEffect::WorkingDirectory(path));
                    }
                }
            })?
            .on_clipboard_write({
                let effects = Rc::clone(&effects);
                move |_terminal, write| {
                    if let Some(content) = write
                        .contents()
                        .find(|content| content.mime == b"text/plain")
                        && content.data.len() <= MAX_CLIPBOARD_BYTES
                    {
                        effects.push(EngineEffect::ClipboardDenied);
                    }
                    write.reply(Err(ClipboardWriteError::Denied)).finish();
                }
            })?
            .on_size({
                let size = Rc::clone(&size);
                move |_terminal| Some(size.get())
            })?
            .on_render_hold({
                let render_hold = Rc::clone(&render_hold);
                let renderer = Rc::clone(&renderer);
                move |terminal, held| {
                    render_hold.set(held.then(Instant::now));
                    // Ghostty calls us synchronously inside vt_write. Never panic
                    // across the FFI boundary or expose the next partial redraw.
                    if let Ok(mut renderer) = renderer.try_borrow_mut() {
                        renderer.hold_changed(terminal, held);
                    }
                }
            })?
            .on_color_scheme({
                let display = Rc::clone(&display);
                move |_terminal| Some(display.get().theme.scheme())
            })?
            .on_xtversion(|_terminal| Some("shitty 0.1"))?
            .on_device_attributes(|_terminal| {
                Some(DeviceAttributes {
                    primary: PrimaryDeviceAttributes::new(
                        ConformanceLevel::VT220,
                        &[
                            DeviceAttributeFeature::ANSI_COLOR,
                            DeviceAttributeFeature::SELECTIVE_ERASE,
                        ],
                    ),
                    secondary: SecondaryDeviceAttributes {
                        device_type: DeviceType::VT220,
                        firmware_version: 1,
                        rom_cartridge: 0,
                    },
                    tertiary: TertiaryDeviceAttributes { unit_id: 0 },
                })
            })?;

        let shell_anchor = terminal
            .track_grid_ref(Point::Active(PointCoordinate { x: 0, y: 0 }))
            .ok();
        Ok(Self {
            terminal,
            images: ImageInput::default(),
            image_clock: Instant::now(),
            animation_deadline: None,
            renderer,
            key_encoder: KeyEncoder::new()?,
            mouse_encoder: MouseEncoder::new()?,
            effects,
            size,
            display,
            render_hold,
            observer: token.map_or_else(OscObserver::new, OscObserver::with_token),
            capture: SemanticCapture::Idle,
            completion_requested: false,
            active: None,
            blocks: BlockStore::default(),
            semantic_revision: 0,
            integration: Integration::Pending,
            shell_anchor,
            sequence: 0,
        })
    }

    /// Only clients able to paint and fetch images opt in.
    pub fn set_graphics(&mut self, enabled: bool) -> Result<(), Error> {
        if self.images.enabled == enabled {
            return Ok(());
        }
        graphics::configure(&mut self.terminal, enabled)?;
        self.images.set_enabled(enabled);
        if enabled {
            let size = self.size.get();
            self.terminal
                .resize(size.columns, size.rows, size.cell_width, size.cell_height)?;
        } else {
            self.animation_deadline = None;
            let mut renderer = self.renderer.borrow_mut();
            renderer.graphics.clear();
            if let Some(Ok(frame)) = renderer.buffered.as_mut() {
                frame.images.clear();
                frame.cell_width = 0;
                frame.cell_height = 0;
            }
        }
        Ok(())
    }

    pub fn image(&self, id: u32, generation: u64) -> Option<bytes::Bytes> {
        self.renderer.borrow().graphics.image(id, generation)
    }

    pub(super) fn initial_cell_size(&mut self, width: u32, height: u32) -> Result<(), Error> {
        let size = self.size.get();
        self.resize(size.rows, size.columns, width, height)
    }

    fn tick_images(&mut self) -> Result<(), Error> {
        self.animation_deadline = None;
        if self.images.enabled && self.render_hold.get().is_none() {
            let now = Instant::now();
            let elapsed = now.duration_since(self.image_clock).as_millis() as u64;
            if let Some(next) = self.terminal.kitty_graphics()?.tick_animation(elapsed)? {
                // Use the animation clock only to request frames. Never drive
                // idle WebViews faster than 30 Hz (15 Hz on mobile).
                let min_gap = if cfg!(any(target_os = "android", target_os = "ios")) {
                    67
                } else {
                    34
                };
                let delay = Duration::from_millis(next.saturating_sub(elapsed).max(min_gap));
                self.animation_deadline = now.checked_add(delay);
            }
        }
        Ok(())
    }

    pub fn feed(&mut self, bytes: &[u8]) {
        let observed = self.observer.observe(bytes);
        let mut offset = 0;
        for observed in observed {
            self.images
                .write(&mut self.terminal, &bytes[offset..observed.end], |reply| {
                    self.effects.write(reply)
                });
            self.handle_semantic_event(observed.event);
            offset = observed.end;
        }
        self.images
            .write(&mut self.terminal, &bytes[offset..], |reply| {
                self.effects.write(reply)
            });
        self.semantic_revision = self.semantic_revision.wrapping_add(1);
    }

    pub(super) fn render_hold_started(&self) -> Option<Instant> {
        self.render_hold.get()
    }

    pub(super) fn frame_available(&self) -> bool {
        self.render_hold.get().is_none() || self.renderer.borrow().buffered.is_some()
    }

    pub(super) fn expire_render_hold(&mut self) -> Result<(), Error> {
        self.terminal.set_mode(Mode::SYNC_OUTPUT, false)?;
        // Programmatic mode changes do not trigger Ghostty's callback.
        self.render_hold.set(None);
        self.renderer.borrow_mut().completed_since_pull = true;
        Ok(())
    }

    #[must_use]
    pub fn completed_blocks(&self) -> Vec<&CommandBlock> {
        self.blocks.completed()
    }

    #[must_use]
    pub fn semantic_revision(&self) -> u64 {
        self.semantic_revision
    }

    /// The versioned semantic projection the frontend renders. The active
    /// block is appended after stored completed items; the store owns their
    /// bounded, immutable history.
    #[must_use]
    pub fn semantic_snapshot(&self) -> ShittyUiSnapshot {
        self.semantic_update(None).snapshot
    }

    #[must_use]
    pub fn semantic_update(&self, after: Option<u64>) -> crate::blocks::SemanticUpdate {
        let history = self.blocks.items();
        // Allocation order can differ from freeze order when background output
        // arrives during editing. Only match the exact ID in current feed order.
        let split = after
            .and_then(|id| history.iter().position(|item| item.id() == id))
            .map_or(0, |i| i + 1);
        let retained = (split > 0).then(|| (history[0].id(), history[split - 1].id()));
        let mut items = history[split..].to_vec();
        if let Some(item) = self.active_feed_item() {
            items.push(item);
        }
        crate::blocks::SemanticUpdate {
            retained,
            snapshot: ShittyUiSnapshot {
                version: SNAPSHOT_VERSION,
                revision: self.semantic_revision,
                integration: self.integration,
                items,
            },
        }
    }

    /// Derives the active editing/running block on pull. Completed immutability
    /// lives in the store; the active block is re-derived from live grid
    /// semantics, so it may only ever change while it is mutable.
    fn active_feed_item(&self) -> Option<FeedItem> {
        let active = self.active.as_ref()?;
        match &self.capture {
            SemanticCapture::Input {
                starts, line_count, ..
            } => {
                let Some(input) = self.format_command_input(starts, *line_count) else {
                    return Some(FeedItem::Command(CommandBlock {
                        id: active.id,
                        phase: Phase::Editing,
                        command: String::new(),
                        cursor_offset: Some(0),
                        output: Vec::new(),
                        working_directory: None,
                        exit_status: None,
                        duration_ms: None,
                        command_truncated: false,
                        output_truncated: false,
                    }));
                };
                let (command, command_truncated) = bounded_command(input.command);
                let cursor_offset = Some(input.cursor_offset.min(command.chars().count()));
                let (completion, bounded_completion) = bounded_output(input.completion);
                let output_truncated = input.completion_truncated || bounded_completion;
                Some(FeedItem::Command(CommandBlock {
                    id: active.id,
                    phase: Phase::Editing,
                    command,
                    cursor_offset,
                    output: completion,
                    working_directory: None,
                    exit_status: None,
                    duration_ms: None,
                    command_truncated,
                    output_truncated,
                }))
            }
            SemanticCapture::Executing {
                started: _,
                output_start,
                command,
                command_truncated,
                working_directory,
            } => {
                // Alternate-screen cells never enter the feed, even while the
                // command that launched the TUI is still running.
                let (output, output_truncated) =
                    if self.terminal.active_screen().ok() == Some(Screen::Primary) {
                        self.format_command_output(output_start)
                            .map(|text| bounded_output(logical_lines(&text)))
                            .unwrap_or_default()
                    } else {
                        (Vec::new(), false)
                    };
                Some(FeedItem::Command(CommandBlock {
                    id: active.id,
                    phase: Phase::Running,
                    command: command.clone(),
                    cursor_offset: None,
                    output,
                    working_directory: working_directory.clone(),
                    exit_status: None,
                    duration_ms: None,
                    command_truncated: *command_truncated,
                    output_truncated,
                }))
            }
            SemanticCapture::Idle => Some(FeedItem::Command(CommandBlock {
                id: active.id,
                phase: Phase::Editing,
                command: String::new(),
                cursor_offset: Some(0),
                output: Vec::new(),
                working_directory: None,
                exit_status: None,
                duration_ms: None,
                command_truncated: false,
                output_truncated: false,
            })),
        }
    }

    fn handle_semantic_event(&mut self, event: SemanticEvent) {
        match event {
            SemanticEvent::PromptStart => self.handle_prompt_start(),
            SemanticEvent::ContinuationStart => self.handle_continuation_start(),
            SemanticEvent::PromptInput => self.handle_prompt_input(),
            SemanticEvent::InputLineCount { count } => self.handle_input_line_count(count),
            SemanticEvent::CommandStart => self.handle_command_start(),
            SemanticEvent::CommandFinished { exit_status } => self.finish_execution(exit_status),
        }
    }

    fn handle_prompt_start(&mut self) {
        self.completion_requested = false;
        if matches!(self.capture, SemanticCapture::Executing { .. }) {
            // Nested or repeated prompt marker while a command runs: the
            // executing block keeps its identity and output region.
            return;
        }
        self.capture = SemanticCapture::Idle;
        // Startup and unattributed primary output since the last boundary
        // becomes a bounded shell output item; never silently dropped.
        let anchor = self.shell_anchor.take();
        if let Some(anchor) = anchor {
            self.freeze_unattributed_output(&anchor);
        }
        self.shell_anchor = self.track_cursor();
        self.integration = Integration::Active;
        if self.active.is_none() {
            let id = self.blocks.allocate_id();
            self.active = Some(ActiveBlock {
                id,
                phase: Phase::Editing,
            });
        }
    }

    fn handle_continuation_start(&mut self) {
        if let SemanticCapture::Input {
            continuation_pending,
            ..
        } = &mut self.capture
        {
            *continuation_pending = true;
        }
    }

    fn handle_input_line_count(&mut self, count: usize) {
        if let SemanticCapture::Input { line_count, .. } = &mut self.capture {
            *line_count = count.clamp(1, MAX_ZLE_INPUT_LINES);
        }
    }

    fn handle_prompt_input(&mut self) {
        if matches!(self.capture, SemanticCapture::Executing { .. }) {
            return;
        }
        let Some(start) = self.track_cursor() else {
            return;
        };
        match &mut self.capture {
            SemanticCapture::Idle => {
                self.capture = SemanticCapture::Input {
                    starts: vec![start],
                    continuation_pending: false,
                    line_count: 1,
                };
            }
            SemanticCapture::Input {
                starts,
                continuation_pending,
                line_count,
            } => {
                if !*continuation_pending {
                    starts.clear();
                    *line_count = 1;
                }
                starts.push(start);
                *line_count = (*line_count).max(starts.len());
                *continuation_pending = false;
            }
            SemanticCapture::Executing { .. } => return,
        }
        if self.active.is_none() {
            let id = self.blocks.allocate_id();
            self.active = Some(ActiveBlock {
                id,
                phase: Phase::Editing,
            });
        }
    }

    fn handle_command_start(&mut self) {
        self.completion_requested = false;
        if matches!(self.capture, SemanticCapture::Executing { .. }) {
            // A repeated C freezes the previous block with unknown status
            // before recovery starts the next one.
            self.finish_execution(None);
        }
        let previous = std::mem::replace(&mut self.capture, SemanticCapture::Idle);
        let command = match previous {
            SemanticCapture::Input {
                starts, line_count, ..
            } => self
                .format_command_input(&starts, line_count)
                .map(|input| input.command.trim_end().to_owned())
                .unwrap_or_default(),
            SemanticCapture::Idle | SemanticCapture::Executing { .. } => String::new(),
        };
        // Background output received while zsh was at the prompt belongs to
        // the feed, not to the command about to start.
        let anchor = self.shell_anchor.take();
        if let Some(anchor) = anchor {
            self.freeze_unattributed_output(&anchor);
        }
        let Some(output_start) = self.track_cursor() else {
            return;
        };
        let (command, command_truncated) = bounded_command(command);
        let id = match self.active.take() {
            Some(active) => active.id,
            None => self.blocks.allocate_id(),
        };
        self.active = Some(ActiveBlock {
            id,
            phase: Phase::Running,
        });
        let working_directory = self.terminal.pwd().ok().and_then(decode_working_directory);
        self.capture = SemanticCapture::Executing {
            started: std::time::Instant::now(),
            output_start,
            command,
            command_truncated,
            working_directory,
        };
        self.shell_anchor = self.track_cursor();
    }

    fn finish_execution(&mut self, exit_status: Option<i32>) {
        let previous = std::mem::replace(&mut self.capture, SemanticCapture::Idle);
        let SemanticCapture::Executing {
            started,
            output_start,
            command,
            command_truncated,
            working_directory,
        } = previous
        else {
            return;
        };
        let Some(active) = self.active.take() else {
            return;
        };
        let duration_ms = u64::try_from(started.elapsed().as_millis()).ok();
        // Alternate-screen cells never enter the feed. If completion arrives
        // while the alternate screen is presented (recovery), the block still
        // freezes with unknown status and safely empty output.
        let output = if self.terminal.active_screen().ok() == Some(Screen::Primary) {
            self.format_command_output(&output_start)
                .map_or_else(Vec::new, |text| logical_lines(&text))
        } else {
            Vec::new()
        };
        if duration_ms.is_some_and(|ms| ms >= 10_000) && exit_status.is_some() {
            self.effects.push(EngineEffect::LongCommandFinished);
        }
        self.blocks.push_completed(CommandBlock {
            id: active.id,
            phase: Phase::Completed,
            command,
            cursor_offset: None,
            output,
            working_directory,
            exit_status,
            duration_ms,
            command_truncated,
            output_truncated: false,
        });
        self.shell_anchor = self.track_cursor();
        // A finished command lands on its prompt: if the reader drifted into
        // scrollback while it ran, show the result instead of the middle of it.
        let _ = self.scroll_viewport(ViewportScroll::Bottom);
    }

    /// Converts the unattributed primary region (anchor to cursor) into a
    /// bounded shell output item when it contains real output cells.
    fn freeze_unattributed_output(&mut self, anchor: &TrackedGridRef) {
        if self.terminal.active_screen().ok() != Some(Screen::Primary) {
            return;
        }
        let Some(text) = self.format_command_output(anchor) else {
            return;
        };
        let lines = logical_lines(&text);
        if !lines.is_empty() {
            let _ = self.blocks.push_shell_output(lines);
        }
    }

    fn track_cursor(&self) -> Option<TrackedGridRef> {
        let point = self.cursor_point()?;
        self.terminal.track_grid_ref(Point::Active(point)).ok()
    }

    fn cursor_point(&self) -> Option<PointCoordinate> {
        Some(PointCoordinate {
            x: self.terminal.cursor_x().ok()?,
            y: u32::from(self.terminal.cursor_y().ok()?),
        })
    }

    /// Separates the zsh buffer rows from tab completion rows. OSC 133 B marks
    /// shell input starts, while the bounded ZLE line count covers literal
    /// newlines inserted inside one editable buffer; soft wraps remain attached.
    /// Extra input-tagged rows are exposed only after a local Tab request and
    /// only when no text remains after the caret, because multiline zsh history
    /// suggestions use the same terminal semantics.
    fn format_command_input(
        &self,
        starts: &[TrackedGridRef],
        line_count: usize,
    ) -> Option<FormattedInput> {
        let cols = self.terminal.cols().ok()?;
        let rows = self.terminal.rows().ok()?;
        let bottom_ref = self
            .terminal
            .grid_ref(Point::Active(PointCoordinate {
                x: 0,
                y: u32::from(rows.saturating_sub(1)),
            }))
            .ok()?;
        let bottom = self
            .terminal
            .point_from_grid_ref(bottom_ref, PointSpace::Screen)
            .ok()??;
        let cursor_ref = self
            .terminal
            .grid_ref(Point::Active(self.cursor_point()?))
            .ok()?;
        let cursor = self
            .terminal
            .point_from_grid_ref(cursor_ref, PointSpace::Screen)
            .ok()??;
        let starts: Vec<PointCoordinate> = starts
            .iter()
            .filter_map(|start| start.point(PointSpace::Screen).ok().flatten())
            .collect();
        let first_y = starts.iter().map(|start| start.y).min()?;

        let mut command = String::new();
        let mut cursor_offset = None;
        let mut command_rows = std::collections::HashSet::new();
        let logical_line_count = line_count.max(starts.len()).min(MAX_ZLE_INPUT_LINES);
        let mut next_implicit_y = starts.first()?.y;
        for index in 0..logical_line_count {
            if index > 0 {
                command.push('\n');
            }
            let mut y = starts.get(index).map_or(next_implicit_y, |start| start.y);
            loop {
                command_rows.insert(y);
                if y == cursor.y {
                    let (prefix, _) = self.format_input_row(y, cursor.x)?;
                    cursor_offset = Some(command.chars().count() + prefix.chars().count());
                }
                let (row, _) = self.format_input_row(y, cols)?;
                command.push_str(&row);
                let row_ref = self
                    .terminal
                    .grid_ref(Point::Screen(PointCoordinate { x: 0, y }))
                    .ok()?;
                if !row_ref.row().ok()?.is_wrapped().ok()? || y >= bottom.y {
                    break;
                }
                y = y.saturating_add(1);
            }
            next_implicit_y = y.saturating_add(1);
        }

        let command_length = command.chars().count();
        let cursor_offset = cursor_offset.unwrap_or(command_length);
        let mut completion = Vec::new();
        let mut completion_truncated = false;
        if self.completion_requested && cursor_offset >= command_length {
            for y in first_y..=bottom.y {
                if command_rows.contains(&y) {
                    continue;
                }
                let (row, has_input) = self.format_input_row(y, cols)?;
                if has_input && !row.is_empty() {
                    if completion.len() >= MAX_LIVE_COMPLETION_LINES {
                        completion.push(COMPLETION_TRUNCATION_LINE.to_owned());
                        completion_truncated = true;
                        break;
                    }
                    completion.push(row);
                }
            }
        }
        Some(FormattedInput {
            command,
            cursor_offset,
            completion,
            completion_truncated,
        })
    }

    fn format_input_row(&self, y: u32, end_x: u16) -> Option<(String, bool)> {
        let mut row = String::new();
        let mut previous_end = None;
        let mut has_input = false;
        for x in 0..end_x {
            let grid_ref = self
                .terminal
                .grid_ref(Point::Screen(PointCoordinate { x, y }))
                .ok()?;
            let cell = grid_ref.cell().ok()?;
            if cell.semantic_content().ok() != Some(CellSemanticContent::Input)
                || cell.has_text().ok() != Some(true)
            {
                continue;
            }
            if matches!(
                cell.wide().ok(),
                Some(CellWide::SpacerHead | CellWide::SpacerTail)
            ) {
                continue;
            }
            if let Some(previous_end) = previous_end {
                row.extend(std::iter::repeat_n(
                    ' ',
                    usize::from(x.saturating_sub(previous_end)),
                ));
            }
            row.push_str(&grid_ref_text(&grid_ref)?);
            previous_end = Some(
                x.saturating_add(if cell.wide().ok() == Some(CellWide::Wide) {
                    2
                } else {
                    1
                }),
            );
            has_input = true;
        }
        Some((row, has_input))
    }

    fn format_command_output(&self, start: &TrackedGridRef) -> Option<String> {
        let start_point = start.point(PointSpace::Screen).ok()??;
        let end_ref = self
            .terminal
            .grid_ref(Point::Active(self.cursor_point()?))
            .ok()?;
        let end = self
            .terminal
            .point_from_grid_ref(end_ref, PointSpace::Screen)
            .ok()??;
        if (start_point.y, start_point.x) > (end.y, end.x) {
            return None;
        }
        let cols = self.terminal.cols().ok()?;
        for y in start_point.y..=end.y {
            let first_x = if y == start_point.y { start_point.x } else { 0 };
            let last_x = if y == end.y {
                end.x
            } else {
                cols.saturating_sub(1)
            };
            for x in first_x..=last_x {
                let grid_ref = self
                    .terminal
                    .grid_ref(Point::Screen(PointCoordinate { x, y }))
                    .ok()?;
                let cell = grid_ref.cell().ok()?;
                if cell.semantic_content().ok() == Some(CellSemanticContent::Output)
                    && cell.has_text().ok() == Some(true)
                {
                    let text = self.format_output_at(grid_ref)?;
                    let blank_rows =
                        usize::try_from(y.saturating_sub(start_point.y.saturating_add(1))).ok()?;
                    if blank_rows == 0 {
                        return Some(text);
                    }
                    let mut output = String::with_capacity(blank_rows.saturating_add(text.len()));
                    output.extend(std::iter::repeat_n('\n', blank_rows));
                    output.push_str(&text);
                    return Some(output);
                }
            }
        }
        Some(String::new())
    }

    fn format_output_at(&self, grid_ref: GridRef<'_>) -> Option<String> {
        let selection = self.terminal.select_output(grid_ref).ok()??;
        let mut formatter = Formatter::new(&self.terminal).ok()?;
        formatter.set_selection(Some(selection)).ok()?;
        let bytes = formatter
            .set_format(Format::Plain)
            .ok()?
            .set_unwrap(true)
            .ok()?
            .set_trim(true)
            .ok()?
            .format_alloc(None)
            .ok()?;
        let text = String::from_utf8_lossy(bytes.as_ref());
        if !text.contains(IMAGE_PLACEHOLDER) {
            return Some(text.into_owned());
        }
        // A virtual image cell carries a private scalar plus combining marks.
        // Preserve the text around it without storing those marks in ShittyUI.
        Some(
            text.graphemes(true)
                .map(|g| {
                    if g.starts_with(IMAGE_PLACEHOLDER) {
                        " "
                    } else {
                        g
                    }
                })
                .collect(),
        )
    }

    pub fn scroll_viewport(&mut self, scroll: ViewportScroll) -> Result<bool, Error> {
        let before = self.terminal.scrollbar()?.offset;
        self.terminal.scroll_viewport(match scroll {
            ViewportScroll::Bottom => GhosttyScrollViewport::Bottom,
            ViewportScroll::Delta(delta) => GhosttyScrollViewport::Delta(delta as isize),
        })?;
        Ok(self.terminal.scrollbar()?.offset != before)
    }

    pub fn resize(
        &mut self,
        rows: u16,
        cols: u16,
        cell_width_px: u32,
        cell_height_px: u32,
    ) -> Result<(), Error> {
        self.terminal
            .resize(cols, rows, cell_width_px, cell_height_px)?;
        self.renderer.borrow_mut().graphics.cell_size = (cell_width_px, cell_height_px);
        self.size.set(SizeReportSize {
            rows,
            columns: cols,
            cell_width: cell_width_px,
            cell_height: cell_height_px,
        });
        Ok(())
    }

    /// Return whether the renderer needs a fresh palette.
    pub fn set_display(&mut self, display: TerminalDisplay) -> Result<bool, Error> {
        let previous = self.display.get();
        let repaint = previous.theme != display.theme;
        if repaint {
            display.theme.apply(&mut self.terminal)?;
        }
        self.display.set(display);
        if previous.theme.scheme() != display.theme.scheme()
            && self.terminal.mode(Mode::COLOR_SCHEME_REPORT)?
        {
            let mut bytes = [0; 16];
            let len = display.theme.scheme().encode(&mut bytes)?;
            self.effects
                .push(EngineEffect::PtyWrite(bytes[..len].to_vec()));
        }
        if previous.visible != display.visible && self.terminal.mode(Mode::VISIBILITY_REPORT)? {
            self.effects
                .push(EngineEffect::PtyWrite(display.visibility().to_vec()));
        }
        Ok(repaint)
    }

    pub fn encode_key(&mut self, input: &KeyInput) -> Result<Vec<u8>, Error> {
        if input.action != KeyAction::Release {
            self.completion_requested = matches!(input.code, KeyCode::Tab);
        }
        self.key_encoder.set_options_from_terminal(&self.terminal);
        // The layout already applied Shift to printable text. Ghostty still
        // has the full modifier state when the app asks to report all keys.
        let mut consumed = GhosttyMods::empty();
        if input.modifiers.shift
            && let Some(base) = input.unshifted
            && let Some(typed) = input.text.as_deref().and_then(|text| text.chars().next())
            && base != typed
        {
            consumed.insert(GhosttyMods::SHIFT);
        }
        let mut event = GhosttyKeyEvent::new()?;
        event
            .set_action(map_action(input.action))
            .set_key(map_key(&input.code))
            .set_mods(map_modifiers(input.modifiers))
            .set_consumed_mods(consumed)
            .set_composing(false)
            .set_utf8(input.text.clone());
        if let Some(unshifted) = input.unshifted.or_else(|| character_key(&input.code)) {
            event.set_unshifted_codepoint(unshifted);
        }
        let mut output = Vec::with_capacity(48);
        self.key_encoder.encode_to_vec(&event, &mut output)?;
        if input.action == KeyAction::Tap {
            event.set_action(GhosttyKeyAction::Release);
            self.key_encoder.encode_to_vec(&event, &mut output)?;
        }
        Ok(output)
    }

    pub fn encode_text(&mut self, text: &str) -> Vec<u8> {
        self.completion_requested = false;
        text.as_bytes().to_vec()
    }

    pub fn encode_focus(&self, focused: bool) -> Result<Vec<u8>, Error> {
        if !self.terminal.mode(Mode::FOCUS_EVENT)? {
            return Ok(Vec::new());
        }
        let event = if focused {
            GhosttyFocusEvent::Gained
        } else {
            GhosttyFocusEvent::Lost
        };
        let mut output = vec![0; 8];
        let written = event.encode(&mut output)?;
        output.truncate(written);
        Ok(output)
    }

    pub fn encode_mouse(&mut self, input: &MouseInput) -> Result<Vec<u8>, Error> {
        let size = self.size.get();
        self.mouse_encoder
            .set_options_from_terminal(&self.terminal)
            .set_size(mouse::EncoderSize {
                screen_width: u32::from(size.columns).saturating_mul(size.cell_width),
                screen_height: u32::from(size.rows).saturating_mul(size.cell_height),
                cell_width: size.cell_width.max(1),
                cell_height: size.cell_height.max(1),
                padding_top: 0,
                padding_bottom: 0,
                padding_right: 0,
                padding_left: 0,
            })?
            .set_any_button_pressed(input.any_button_pressed)
            .set_track_last_cell(true);
        let mut event = GhosttyMouseEvent::new()?;
        event
            .set_action(map_mouse_action(input.action))
            .set_button(input.button.map(map_mouse_button))
            .set_mods(map_modifiers(input.modifiers))
            .set_position(mouse::Position {
                x: input.x,
                y: input.y,
            });
        let mut output = Vec::with_capacity(32);
        self.mouse_encoder.encode_to_vec(&event, &mut output)?;
        Ok(output)
    }

    pub fn encode_paste(&mut self, text: &str) -> Result<Vec<u8>, Error> {
        self.completion_requested = false;
        let mut input = text.as_bytes().to_vec();
        let bracketed = self.terminal.mode(Mode::BRACKETED_PASTE)?;
        let mut output = vec![0; input.len() + 16];
        let written = paste::encode(&mut input, bracketed, &mut output)?;
        output.truncate(written);
        Ok(output)
    }

    pub fn take_effects(&self) -> Vec<EngineEffect> {
        self.effects.take()
    }

    pub fn snapshot(&mut self) -> Result<Snapshot, Error> {
        self.tick_images()?;
        let mut renderer = self.renderer.borrow_mut();
        let buffered = renderer.buffered.take();
        let mut output = match buffered {
            Some(frame) if self.render_hold.get().is_some() => frame?,
            None => renderer.capture(&self.terminal)?,
            Some(previous) => {
                let mut latest = renderer.capture(&self.terminal)?;
                // Capturing the earlier grid cleared its dirty bits. Carry only
                // those rows forward so small updates don't trigger a panel flash.
                if let Ok(frame) = previous
                    && !frame.full_damage
                    && frame.cols == latest.cols
                    && frame.rows == latest.rows
                    && frame.alt_screen == latest.alt_screen
                {
                    for (row, old) in latest.row_meta.iter_mut().zip(frame.row_meta) {
                        row.flags |= old.flags & ROW_DIRTY;
                    }
                } else {
                    latest.full_damage = true;
                }
                latest
            }
        };
        renderer.completed_since_pull = false;
        renderer.graphics.publish();
        if output.images.is_empty() {
            self.animation_deadline = None;
        }
        self.sequence = self.sequence.wrapping_add(1);
        output.sequence = self.sequence;
        Ok(output)
    }
}

impl FrameRenderer {
    fn hold_changed(&mut self, terminal: &Terminal<'static, '_>, held: bool) {
        if !held {
            self.completed_since_pull = true;
        } else if self.completed_since_pull && self.buffered.is_none() {
            // End and start can share a single SSH read. Keep at most one
            // completed grid until the consumer pulls, even during a burst.
            self.buffered = Some(self.capture(terminal));
        }
    }

    fn capture(&mut self, terminal: &Terminal<'static, '_>) -> Result<Snapshot, Error> {
        let render = self.render_state.update(terminal)?;
        let dirty = render.dirty()?;
        let cols = render.cols()?;
        let rows = render.rows()?;
        let colors = render.colors()?;
        let cursor = render.cursor_viewport()?;
        let mut output = Snapshot::new(cols, rows);
        output.cursor_visible = render.cursor_visible()? && cursor.is_some();
        if let Some(cursor) = cursor {
            output.cursor_x = cursor.x;
            output.cursor_y = cursor.y;
        }
        output.cursor_style = map_cursor_style(render.cursor_visual_style()?);
        output.alt_screen = terminal.active_screen()? == Screen::Alternate;
        output.mouse_tracking = terminal.is_mouse_tracking()?;
        output.full_damage = dirty == Dirty::Full;
        output.default_bg = pack_color(colors.background);
        output.default_fg = pack_color(colors.foreground);
        let scrollbar = terminal.scrollbar()?;
        output.scroll_y = scrollbar.offset.min(u64::from(u32::MAX)) as u32;
        output.scroll_total = scrollbar.total.min(u64::from(u32::MAX)) as u32;

        let mut row_index = 0usize;
        let mut row_iteration = self.rows.update(&render)?;
        while let Some(row) = row_iteration.next() {
            let raw_row = row.raw_row()?;
            let mut row_flags = 0;
            if row.dirty()? {
                row_flags |= ROW_DIRTY;
            }
            if raw_row.is_wrapped()? {
                row_flags |= ROW_WRAPPED;
            }
            if raw_row.is_wrap_continuation()? {
                row_flags |= ROW_WRAP_CONTINUATION;
            }
            match raw_row.semantic_prompt()? {
                RowSemanticPrompt::None => {}
                RowSemanticPrompt::Prompt => row_flags |= ROW_PROMPT,
                RowSemanticPrompt::Continuation => row_flags |= ROW_PROMPT_CONTINUATION,
            }
            if let Some(metadata) = output.row_meta.get_mut(row_index) {
                metadata.flags = row_flags;
            }

            let mut cell_index = row_index * usize::from(cols);
            let mut cell_iteration = self.cells.update(row)?;
            while let Some(cell) = cell_iteration.next() {
                let raw_cell = cell.raw_cell()?;
                let style = cell.style()?;
                let mut grapheme = cell.graphemes()?;
                if grapheme.first() == Some(&IMAGE_PLACEHOLDER) {
                    grapheme.clear();
                }
                let flags = map_style(&style) | map_width(raw_cell.wide()?);
                let fg = cell.fg_color()?.map_or(DEFAULT_COLOR, pack_color);
                let bg = cell.bg_color()?.map_or(DEFAULT_COLOR, pack_color);
                if let Some(target) = output.cells.get_mut(cell_index) {
                    *target = Cell {
                        cp: grapheme.first().copied().map_or(0, u32::from),
                        fg,
                        bg,
                        flags,
                    };
                }
                if grapheme.len() > 1 {
                    output.put_grapheme(
                        row_index as u16,
                        (cell_index % usize::from(cols)) as u16,
                        &grapheme,
                        fg,
                        bg,
                        flags,
                    );
                }
                cell_index += 1;
            }
            row.set_dirty(false)?;
            row_index += 1;
        }
        self.graphics.capture(terminal, &render, &mut output)?;
        render.set_dirty(Dirty::Clean)?;
        Ok(output)
    }
}

fn bounded_metadata(value: &str) -> String {
    let mut end = value.len().min(MAX_METADATA_BYTES);
    while !value.is_char_boundary(end) {
        end -= 1;
    }
    value[..end].to_owned()
}

fn decode_working_directory(value: &[u8]) -> Option<String> {
    let value = std::str::from_utf8(value).ok()?;
    if value.starts_with('/') {
        return Some(bounded_metadata(value));
    }
    let host_and_path = value.strip_prefix("file://")?;
    let encoded_path = &host_and_path[host_and_path.find('/')?..];
    let bytes = encoded_path.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len().min(MAX_METADATA_BYTES));
    let mut index = 0;
    while index < bytes.len() && decoded.len() < MAX_METADATA_BYTES {
        if bytes[index] == b'%'
            && index + 2 < bytes.len()
            && let (Some(high), Some(low)) =
                (hex_value(bytes[index + 1]), hex_value(bytes[index + 2]))
        {
            decoded.push(high * 16 + low);
            index += 3;
        } else {
            decoded.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(decoded).ok()
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn grid_ref_text(grid_ref: &GridRef<'_>) -> Option<String> {
    let mut stack = ['\0'; 8];
    match grid_ref.graphemes(&mut stack) {
        Ok(length) => Some(stack[..length].iter().collect()),
        Err(Error::OutOfSpace { required }) => {
            let mut graphemes = vec!['\0'; required];
            let length = grid_ref.graphemes(&mut graphemes).ok()?;
            Some(graphemes[..length].iter().collect())
        }
        Err(_) => None,
    }
}

fn logical_lines(text: &str) -> Vec<String> {
    let text = text.trim_end_matches(['\r', '\n']);
    if text.is_empty() {
        Vec::new()
    } else {
        text.split('\n')
            .map(|line| line.strip_suffix('\r').unwrap_or(line).to_owned())
            .collect()
    }
}

fn pack_color(color: Rgb) -> u32 {
    (u32::from(color.r) << 16) | (u32::from(color.g) << 8) | u32::from(color.b)
}

fn map_cursor_style(style: CursorVisualStyle) -> CursorStyle {
    match style {
        CursorVisualStyle::Bar => CursorStyle::Bar,
        CursorVisualStyle::Block => CursorStyle::Block,
        CursorVisualStyle::Underline => CursorStyle::Underline,
        CursorVisualStyle::BlockHollow => CursorStyle::BlockHollow,
        _ => CursorStyle::Block,
    }
}

fn map_style(style: &libghostty_vt::style::Style) -> u16 {
    let mut flags = 0;
    flags |= u16::from(style.bold) * FLAG_BOLD;
    flags |= u16::from(style.faint) * FLAG_DIM;
    flags |= u16::from(style.italic) * FLAG_ITALIC;
    flags |= u16::from(style.blink) * FLAG_BLINK;
    flags |= u16::from(style.inverse) * FLAG_REVERSE;
    flags |= u16::from(style.invisible) * FLAG_HIDDEN;
    flags |= u16::from(style.strikethrough) * FLAG_STRIKE;
    flags |= u16::from(style.overline) * FLAG_OVERLINE;
    flags
        | match style.underline {
            Underline::None => 0,
            Underline::Single => FLAG_UNDERLINE,
            Underline::Double => FLAG_UNDERLINE_DOUBLE,
            Underline::Curly => FLAG_UNDERLINE_CURLY,
            Underline::Dotted => FLAG_UNDERLINE_DOTTED,
            Underline::Dashed => FLAG_UNDERLINE_DASHED,
            _ => FLAG_UNDERLINE,
        }
}

fn map_width(width: CellWide) -> u16 {
    match width {
        CellWide::Narrow => 0,
        CellWide::Wide => FLAG_WIDE,
        CellWide::SpacerTail => FLAG_SPACER_TAIL,
        CellWide::SpacerHead => FLAG_SPACER_HEAD,
    }
}

fn map_action(action: KeyAction) -> GhosttyKeyAction {
    match action {
        KeyAction::Press | KeyAction::Tap => GhosttyKeyAction::Press,
        KeyAction::Release => GhosttyKeyAction::Release,
        KeyAction::Repeat => GhosttyKeyAction::Repeat,
    }
}

fn map_modifiers(modifiers: KeyModifiers) -> GhosttyMods {
    let mut result = GhosttyMods::empty();
    result.set(GhosttyMods::SHIFT, modifiers.shift);
    result.set(GhosttyMods::ALT, modifiers.alt);
    result.set(GhosttyMods::CTRL, modifiers.control);
    result.set(GhosttyMods::SUPER, modifiers.meta);
    result.set(GhosttyMods::CAPS_LOCK, modifiers.caps_lock);
    result.set(GhosttyMods::NUM_LOCK, modifiers.num_lock);
    result
}

fn map_mouse_action(action: MouseAction) -> mouse::Action {
    match action {
        MouseAction::Press => mouse::Action::Press,
        MouseAction::Release => mouse::Action::Release,
        MouseAction::Motion => mouse::Action::Motion,
    }
}

fn map_mouse_button(button: MouseButton) -> mouse::Button {
    match button {
        MouseButton::Left => mouse::Button::Left,
        MouseButton::Right => mouse::Button::Right,
        MouseButton::Middle => mouse::Button::Middle,
        MouseButton::Four => mouse::Button::Four,
        MouseButton::Five => mouse::Button::Five,
    }
}

fn character_key(code: &KeyCode) -> Option<char> {
    match code {
        KeyCode::Character(character) => Some(*character),
        _ => None,
    }
}

fn map_key(code: &KeyCode) -> GhosttyKey {
    match code {
        KeyCode::Character(character) => match character.to_ascii_lowercase() {
            'a' => GhosttyKey::A,
            'b' => GhosttyKey::B,
            'c' => GhosttyKey::C,
            'd' => GhosttyKey::D,
            'e' => GhosttyKey::E,
            'f' => GhosttyKey::F,
            'g' => GhosttyKey::G,
            'h' => GhosttyKey::H,
            'i' => GhosttyKey::I,
            'j' => GhosttyKey::J,
            'k' => GhosttyKey::K,
            'l' => GhosttyKey::L,
            'm' => GhosttyKey::M,
            'n' => GhosttyKey::N,
            'o' => GhosttyKey::O,
            'p' => GhosttyKey::P,
            'q' => GhosttyKey::Q,
            'r' => GhosttyKey::R,
            's' => GhosttyKey::S,
            't' => GhosttyKey::T,
            'u' => GhosttyKey::U,
            'v' => GhosttyKey::V,
            'w' => GhosttyKey::W,
            'x' => GhosttyKey::X,
            'y' => GhosttyKey::Y,
            'z' => GhosttyKey::Z,
            '0' => GhosttyKey::Digit0,
            '1' => GhosttyKey::Digit1,
            '2' => GhosttyKey::Digit2,
            '3' => GhosttyKey::Digit3,
            '4' => GhosttyKey::Digit4,
            '5' => GhosttyKey::Digit5,
            '6' => GhosttyKey::Digit6,
            '7' => GhosttyKey::Digit7,
            '8' => GhosttyKey::Digit8,
            '9' => GhosttyKey::Digit9,
            ' ' => GhosttyKey::Space,
            '-' => GhosttyKey::Minus,
            '=' => GhosttyKey::Equal,
            '[' => GhosttyKey::BracketLeft,
            ']' => GhosttyKey::BracketRight,
            '\\' => GhosttyKey::Backslash,
            ';' => GhosttyKey::Semicolon,
            '\'' => GhosttyKey::Quote,
            ',' => GhosttyKey::Comma,
            '.' => GhosttyKey::Period,
            '/' => GhosttyKey::Slash,
            '`' => GhosttyKey::Backquote,
            _ => GhosttyKey::Unidentified,
        },
        KeyCode::ArrowUp => GhosttyKey::ArrowUp,
        KeyCode::ArrowDown => GhosttyKey::ArrowDown,
        KeyCode::ArrowLeft => GhosttyKey::ArrowLeft,
        KeyCode::ArrowRight => GhosttyKey::ArrowRight,
        KeyCode::Backspace => GhosttyKey::Backspace,
        KeyCode::Delete => GhosttyKey::Delete,
        KeyCode::Enter => GhosttyKey::Enter,
        KeyCode::Escape => GhosttyKey::Escape,
        KeyCode::Tab => GhosttyKey::Tab,
        KeyCode::Home => GhosttyKey::Home,
        KeyCode::End => GhosttyKey::End,
        KeyCode::PageUp => GhosttyKey::PageUp,
        KeyCode::PageDown => GhosttyKey::PageDown,
        KeyCode::Insert => GhosttyKey::Insert,
        KeyCode::ShiftLeft => GhosttyKey::ShiftLeft,
        KeyCode::ShiftRight => GhosttyKey::ShiftRight,
        KeyCode::ControlLeft => GhosttyKey::ControlLeft,
        KeyCode::ControlRight => GhosttyKey::ControlRight,
        KeyCode::AltLeft => GhosttyKey::AltLeft,
        KeyCode::AltRight => GhosttyKey::AltRight,
        KeyCode::MetaLeft => GhosttyKey::MetaLeft,
        KeyCode::MetaRight => GhosttyKey::MetaRight,
        KeyCode::CapsLock => GhosttyKey::CapsLock,
        KeyCode::NumLock => GhosttyKey::NumLock,
        KeyCode::Numpad0 => GhosttyKey::Numpad0,
        KeyCode::Numpad1 => GhosttyKey::Numpad1,
        KeyCode::Numpad2 => GhosttyKey::Numpad2,
        KeyCode::Numpad3 => GhosttyKey::Numpad3,
        KeyCode::Numpad4 => GhosttyKey::Numpad4,
        KeyCode::Numpad5 => GhosttyKey::Numpad5,
        KeyCode::Numpad6 => GhosttyKey::Numpad6,
        KeyCode::Numpad7 => GhosttyKey::Numpad7,
        KeyCode::Numpad8 => GhosttyKey::Numpad8,
        KeyCode::Numpad9 => GhosttyKey::Numpad9,
        KeyCode::NumpadEnter => GhosttyKey::NumpadEnter,
        KeyCode::NumpadMultiply => GhosttyKey::NumpadMultiply,
        KeyCode::NumpadDivide => GhosttyKey::NumpadDivide,
        KeyCode::NumpadDecimal => GhosttyKey::NumpadDecimal,
        KeyCode::NumpadSubtract => GhosttyKey::NumpadSubtract,
        KeyCode::NumpadAdd => GhosttyKey::NumpadAdd,
        KeyCode::NumpadEqual => GhosttyKey::NumpadEqual,
        KeyCode::NumpadSeparator => GhosttyKey::NumpadSeparator,
        KeyCode::NumpadLeft => GhosttyKey::NumpadLeft,
        KeyCode::NumpadRight => GhosttyKey::NumpadRight,
        KeyCode::NumpadUp => GhosttyKey::NumpadUp,
        KeyCode::NumpadDown => GhosttyKey::NumpadDown,
        KeyCode::NumpadHome => GhosttyKey::NumpadHome,
        KeyCode::NumpadEnd => GhosttyKey::NumpadEnd,
        KeyCode::NumpadInsert => GhosttyKey::NumpadInsert,
        KeyCode::NumpadDelete => GhosttyKey::NumpadDelete,
        KeyCode::NumpadPageUp => GhosttyKey::NumpadPageUp,
        KeyCode::NumpadPageDown => GhosttyKey::NumpadPageDown,
        KeyCode::NumpadBegin => GhosttyKey::NumpadBegin,
        KeyCode::ScrollLock => GhosttyKey::ScrollLock,
        KeyCode::Pause => GhosttyKey::Pause,
        KeyCode::PrintScreen => GhosttyKey::PrintScreen,
        KeyCode::Function(number) => match number {
            1 => GhosttyKey::F1,
            2 => GhosttyKey::F2,
            3 => GhosttyKey::F3,
            4 => GhosttyKey::F4,
            5 => GhosttyKey::F5,
            6 => GhosttyKey::F6,
            7 => GhosttyKey::F7,
            8 => GhosttyKey::F8,
            9 => GhosttyKey::F9,
            10 => GhosttyKey::F10,
            11 => GhosttyKey::F11,
            12 => GhosttyKey::F12,
            13 => GhosttyKey::F13,
            14 => GhosttyKey::F14,
            15 => GhosttyKey::F15,
            16 => GhosttyKey::F16,
            17 => GhosttyKey::F17,
            18 => GhosttyKey::F18,
            19 => GhosttyKey::F19,
            20 => GhosttyKey::F20,
            21 => GhosttyKey::F21,
            22 => GhosttyKey::F22,
            23 => GhosttyKey::F23,
            24 => GhosttyKey::F24,
            25 => GhosttyKey::F25,
            _ => GhosttyKey::Unidentified,
        },
    }
}
