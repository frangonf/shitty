//! Ghostty-backed terminal emulation and mode-aware input encoding.
//!
//! Ghostty handles are intentionally `!Send + !Sync`. A [`GhosttyEngine`]
//! must therefore be created, used, and dropped on its owning session thread.

use std::cell::{Cell as ValueCell, RefCell};
use std::rc::Rc;

use libghostty_vt::focus::Event as GhosttyFocusEvent;
use libghostty_vt::key::{
    Action as GhosttyKeyAction, Encoder as KeyEncoder, Event as GhosttyKeyEvent, Key as GhosttyKey,
    Mods as GhosttyMods,
};
use libghostty_vt::mouse::{self, Encoder as MouseEncoder, Event as GhosttyMouseEvent};
use libghostty_vt::paste;
use libghostty_vt::render::{CellIterator, CursorVisualStyle, Dirty, RowIterator};
use libghostty_vt::screen::{CellWide, RowSemanticPrompt, Screen};
use libghostty_vt::style::{RgbColor, Underline};
use libghostty_vt::terminal::{
    ClipboardWriteError, ColorScheme, ConformanceLevel, DeviceAttributeFeature, DeviceAttributes,
    DeviceType, Mode, PrimaryDeviceAttributes, ScrollViewport as GhosttyScrollViewport,
    SecondaryDeviceAttributes, SizeReportSize, TertiaryDeviceAttributes,
};
use libghostty_vt::{Error, RenderState, Terminal, TerminalOptions};

use super::snapshot::{
    Cell, CursorStyle, DEFAULT_COLOR, FLAG_BLINK, FLAG_BOLD, FLAG_DIM, FLAG_HIDDEN, FLAG_ITALIC,
    FLAG_OVERLINE, FLAG_REVERSE, FLAG_SPACER_HEAD, FLAG_SPACER_TAIL, FLAG_STRIKE, FLAG_UNDERLINE,
    FLAG_UNDERLINE_CURLY, FLAG_UNDERLINE_DASHED, FLAG_UNDERLINE_DOTTED, FLAG_UNDERLINE_DOUBLE,
    FLAG_WIDE, ROW_DIRTY, ROW_PROMPT, ROW_PROMPT_CONTINUATION, ROW_WRAP_CONTINUATION, ROW_WRAPPED,
    Snapshot,
};

const MAX_CLIPBOARD_BYTES: usize = 1024 * 1024;
const MAX_METADATA_BYTES: usize = 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EngineEffect {
    PtyWrite(Vec<u8>),
    Bell,
    Title(String),
    WorkingDirectory(String),
    ClipboardDenied,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum KeyAction {
    Press,
    Release,
    Repeat,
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
struct EffectQueue(RefCell<Vec<EngineEffect>>);

impl EffectQueue {
    fn push(&self, effect: EngineEffect) {
        self.0.borrow_mut().push(effect);
    }

    fn take(&self) -> Vec<EngineEffect> {
        std::mem::take(&mut *self.0.borrow_mut())
    }
}

pub struct GhosttyEngine {
    terminal: Terminal<'static, 'static>,
    render_state: RenderState<'static>,
    rows: RowIterator<'static>,
    cells: CellIterator<'static>,
    key_encoder: KeyEncoder<'static>,
    mouse_encoder: MouseEncoder<'static>,
    effects: Rc<EffectQueue>,
    size: Rc<ValueCell<SizeReportSize>>,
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
        let effects = Rc::new(EffectQueue::default());
        let size = Rc::new(ValueCell::new(SizeReportSize {
            rows,
            columns: cols,
            cell_width: 1,
            cell_height: 1,
        }));
        let mut terminal = Terminal::new(TerminalOptions {
            cols,
            rows,
            max_scrollback,
        })?;

        terminal
            .on_pty_write({
                let effects = Rc::clone(&effects);
                move |_terminal, bytes| effects.push(EngineEffect::PtyWrite(bytes.to_vec()))
            })?
            .on_bell({
                let effects = Rc::clone(&effects);
                move |_terminal| effects.push(EngineEffect::Bell)
            })?
            .on_title_changed({
                let effects = Rc::clone(&effects);
                move |terminal| {
                    if let Ok(title) = terminal.title() {
                        effects.push(EngineEffect::Title(bounded_metadata(title)));
                    }
                }
            })?
            .on_pwd_changed({
                let effects = Rc::clone(&effects);
                move |terminal| {
                    if let Ok(path) = terminal.pwd() {
                        effects.push(EngineEffect::WorkingDirectory(bounded_metadata(path)));
                    }
                }
            })?
            .on_clipboard_write({
                let effects = Rc::clone(&effects);
                move |_terminal, write| {
                    if let Some(content) = write
                        .contents()
                        .find(|content| content.mime == "text/plain")
                        && content.data.len() <= MAX_CLIPBOARD_BYTES
                    {
                        effects.push(EngineEffect::ClipboardDenied);
                    }
                    Err(ClipboardWriteError::Denied)
                }
            })?
            .on_size({
                let size = Rc::clone(&size);
                move |_terminal| Some(size.get())
            })?
            .on_color_scheme(|_terminal| Some(ColorScheme::Dark))?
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

        Ok(Self {
            terminal,
            render_state: RenderState::new()?,
            rows: RowIterator::new()?,
            cells: CellIterator::new()?,
            key_encoder: KeyEncoder::new()?,
            mouse_encoder: MouseEncoder::new()?,
            effects,
            size,
            sequence: 0,
        })
    }

    pub fn feed(&mut self, bytes: &[u8]) {
        self.terminal.vt_write(bytes);
    }

    pub fn scroll_viewport(&mut self, scroll: ViewportScroll) -> Result<bool, Error> {
        let before = self.terminal.scrollbar()?.offset;
        self.terminal.scroll_viewport(match scroll {
            ViewportScroll::Bottom => GhosttyScrollViewport::Bottom,
            ViewportScroll::Delta(delta) => GhosttyScrollViewport::Delta(delta as isize),
        });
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
        self.size.set(SizeReportSize {
            rows,
            columns: cols,
            cell_width: cell_width_px,
            cell_height: cell_height_px,
        });
        Ok(())
    }

    pub fn encode_key(&mut self, input: &KeyInput) -> Result<Vec<u8>, Error> {
        self.key_encoder.set_options_from_terminal(&self.terminal);
        let mut event = GhosttyKeyEvent::new()?;
        event
            .set_action(map_action(input.action))
            .set_key(map_key(&input.code))
            .set_mods(map_modifiers(input.modifiers))
            .set_consumed_mods(GhosttyMods::empty())
            .set_composing(false)
            .set_utf8(input.text.clone());
        if let Some(unshifted) = input.unshifted.or_else(|| character_key(&input.code)) {
            event.set_unshifted_codepoint(unshifted);
        }
        let mut output = Vec::with_capacity(16);
        self.key_encoder.encode_to_vec(&event, &mut output)?;
        Ok(output)
    }

    pub fn encode_text(&self, text: &str) -> Vec<u8> {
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
            })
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

    pub fn encode_paste(&self, text: &str) -> Result<Vec<u8>, Error> {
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
        let render = self.render_state.update(&self.terminal)?;
        let dirty = render.dirty()?;
        let cols = render.cols()?;
        let rows = render.rows()?;
        let colors = render.colors()?;
        let cursor = render.cursor_viewport()?;
        self.sequence = self.sequence.wrapping_add(1);

        let mut output = Snapshot::new(cols, rows);
        output.sequence = self.sequence;
        output.cursor_visible = render.cursor_visible()? && cursor.is_some();
        if let Some(cursor) = cursor {
            output.cursor_x = cursor.x;
            output.cursor_y = cursor.y;
        }
        output.cursor_style = map_cursor_style(render.cursor_visual_style()?);
        output.alt_screen = self.terminal.active_screen()? == Screen::Alternate;
        output.mouse_tracking = self.terminal.is_mouse_tracking()?;
        output.full_damage = dirty == Dirty::Full;
        output.default_bg = pack_color(colors.background);
        output.default_fg = pack_color(colors.foreground);
        output.scroll_y = self.terminal.scrollbar()?.offset.min(u64::from(u32::MAX)) as u32;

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
                let grapheme = cell.graphemes()?;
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

fn pack_color(color: RgbColor) -> u32 {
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
        KeyAction::Press => GhosttyKeyAction::Press,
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
            _ => GhosttyKey::Unidentified,
        },
    }
}
