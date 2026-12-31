//! Direct Kitty images only. Ghostty resolves placements against the actual
//! render state, including scrollback, relative and Unicode placements.

use std::collections::HashMap;
use std::io::{self, Read};
use std::sync::OnceLock;

use base64::{Engine, engine::general_purpose::STANDARD};
use bytes::Bytes;
use flate2::read::ZlibDecoder;
use libghostty_vt::alloc::Allocator;
use libghostty_vt::kitty::graphics::{Image, ImageFormat, PlacementIterator};
use libghostty_vt::render::{
    ImageIterator, ImageLayer, ImageProtocol, KittyPlacementKind, Snapshot as RenderSnapshot,
};
use libghostty_vt::screen::Screen;
use libghostty_vt::sys::{DecodePng, DecodedImage, PNG_DECODER, RustPngDecoder};
use libghostty_vt::terminal::Boundary;
use libghostty_vt::{Error, Terminal};

use super::snapshot::{ImagePlacement, MAX_IMAGE_BYTES, MAX_PLACEMENTS, Snapshot};

const MOBILE: bool = cfg!(any(target_os = "android", target_os = "ios"));
const STORAGE: usize = if MOBILE { 12 } else { 32 } * 1024 * 1024;
const IMAGE_LIMIT: usize = if MOBILE {
    8 * 1024 * 1024
} else {
    MAX_IMAGE_BYTES
};
const APC_LIMIT: usize = 64 * 1024;
const GAP_LIMIT: usize = 256;
const MAX_IMAGES: usize = 1024;
const ENCODED_LIMIT: usize = IMAGE_LIMIT.div_ceil(3) * 4;

fn rgba_len(width: u32, height: u32) -> Option<usize> {
    if !(1..=4096).contains(&width) || !(1..=4096).contains(&height) {
        return None;
    }
    let bytes = (width * height * 4) as usize;
    (bytes <= IMAGE_LIMIT).then_some(bytes)
}

struct BoundedPng;

impl DecodePng for BoundedPng {
    fn decode_png<'a>(&self, alloc: &'a Allocator<'_>, data: &[u8]) -> Option<DecodedImage<'a>> {
        // Check the mandatory leading IHDR before the decoder allocates its
        // output. The decoder still validates the whole PNG and converts to RGBA.
        if data.len() > IMAGE_LIMIT || !data.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR") {
            return None;
        }
        let width = u32::from_be_bytes(data.get(16..20)?.try_into().ok()?);
        let height = u32::from_be_bytes(data.get(20..24)?.try_into().ok()?);
        rgba_len(width, height)?;
        RustPngDecoder::new().decode_png(alloc, data)
    }
}

/// Ghostty freezes process-wide hooks at the first library call.
pub(super) fn install_png() -> Result<(), Error> {
    static INSTALLED: OnceLock<Result<(), Error>> = OnceLock::new();
    *INSTALLED.get_or_init(|| PNG_DECODER.install(&BoundedPng))
}

pub(super) fn configure(terminal: &mut Terminal<'_, '_>, enabled: bool) -> Result<(), Error> {
    terminal
        .set_kitty_image_from_file_allowed(false)?
        .set_kitty_image_temp_file_dir(None)?
        .set_kitty_image_from_shared_mem_allowed(false)?
        .set_apc_max_bytes(Some(APC_LIMIT))?
        // The wire limit applies before reassembly. Only complete, validated
        // inline transfers may reach this larger internal limit.
        .set_apc_max_bytes_kitty(Some(if enabled { ENCODED_LIMIT } else { 1 }))?
        .set_kitty_image_storage_limit(Some(if enabled { STORAGE as u64 } else { 0 }))?;
    Ok(())
}

/// Ghostty limits stored pixels, but its transfer and inflate limits are much
/// larger. Stop at Ghostty's own APC boundaries. Only hold the ASCII body of
/// a potential image, leaving every control byte and all VT state to Ghostty.
#[derive(Default)]
pub(super) struct ImageInput {
    pub enabled: bool,
    body: Option<Vec<u8>>,
    pending_escape: bool,
    outer: Option<OuterString>,
    screens: [ImageBudget; 2],
}

// Ghostty reports the ESC byte as a string end even before seeing the
// following backslash. Guard direct graphics admission through a complete
// outer terminator. A doubled ESC in tmux passthrough is still payload.
#[derive(Default)]
struct OuterString {
    osc: bool,
    escape: bool,
    continuation: u8,
}

impl OuterString {
    fn ended(&mut self, bytes: &[u8]) -> bool {
        for &byte in bytes {
            // A raw ST is a terminator. The same byte inside a multibyte
            // title is a UTF-8 continuation, even across SSH reads.
            if self.continuation > 0 && (0x80..=0xbf).contains(&byte) {
                self.continuation -= 1;
                continue;
            }
            self.continuation = match byte {
                0xc2..=0xdf => 1,
                0xe0..=0xef => 2,
                0xf0..=0xf4 => 3,
                _ => 0,
            };
            if matches!(byte, 0x18 | 0x1a | 0x9c)
                || (self.osc && byte == 7)
                || (self.escape && byte == b'\\')
            {
                return true;
            }
            self.escape = !self.escape && byte == 0x1b;
        }
        false
    }
}

impl ImageInput {
    pub fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
        self.screens = Default::default();
        if let Some(body) = &mut self.body {
            // Never revive an upload split across a settings change.
            body.clear();
            body.push(b'!');
        }
    }

    pub fn write(
        &mut self,
        terminal: &mut Terminal<'_, '_>,
        mut bytes: &[u8],
        reply: impl Fn(&[u8]),
    ) {
        while !bytes.is_empty() {
            if let Some(mut body) = self.body.take() {
                if std::mem::take(&mut self.pending_escape) {
                    let terminated = bytes[0] == b'\\';
                    self.finish(terminal, body, terminated, &reply);
                    if terminated {
                        terminal.vt_write(b"\x1b\\");
                        bytes = &bytes[1..];
                    } else {
                        terminal.vt_write(b"\x1b");
                    }
                    continue;
                }
                if body.is_empty() && bytes[0] != b'G' {
                    // This is another application's APC. Keep nested graphics
                    // inert until the outer string is terminated or cancelled.
                    self.outer = Some(OuterString::default());
                    self.abort_upload(terminal);
                    terminal.vt_write(b"!");
                    continue;
                }
                let len = bytes
                    .iter()
                    .position(|byte| !(32..127).contains(byte))
                    .unwrap_or(bytes.len());
                if body.len() + len > APC_LIMIT {
                    // An unknown selector makes the rest of this string inert.
                    terminal.vt_write(b"!");
                    self.abort_upload(terminal);
                    self.outer = Some(OuterString::default());
                } else {
                    body.extend_from_slice(&bytes[..len]);
                    bytes = &bytes[len..];
                    if bytes.is_empty() || bytes == b"\x1b" {
                        self.pending_escape = !bytes.is_empty();
                        self.body = Some(body);
                        return;
                    }
                    let end = if bytes.starts_with(b"\x1b\\") {
                        2
                    } else {
                        usize::from(bytes[0] == 0x9c)
                    };
                    self.finish(terminal, body, end != 0, &reply);
                    if end != 0 {
                        terminal.vt_write(&bytes[..end]);
                        bytes = &bytes[end..];
                        continue;
                    }
                }
            }
            let starts = Boundary::APC_START | Boundary::OSC_START | Boundary::DCS_START;
            let Ok(stop) = terminal.vt_write_until(bytes, starts) else {
                return;
            };
            let consumed = stop.as_ref().map_or(bytes.len(), |start| start.consumed);
            for screen in &mut self.screens {
                if screen
                    .upload
                    .as_mut()
                    .is_some_and(|upload| !upload.accepts_gap(&bytes[..consumed]))
                {
                    screen.upload = None;
                }
            }
            if self
                .outer
                .as_mut()
                .is_some_and(|s| s.ended(&bytes[..consumed]))
            {
                self.outer = None;
            }
            let Some(start) = stop else { return };
            bytes = &bytes[start.consumed..];
            if start.reached.contains(Boundary::APC_START) {
                if self.outer.is_none() && matches!(start.byte, Some(b'_' | 0x9f)) {
                    self.body = Some(Vec::new());
                    continue;
                }
                // SOS, PM and nested APCs share Ghostty's APC parser.
                terminal.vt_write(b"!");
            }
            self.outer.get_or_insert(OuterString {
                osc: start.reached.contains(Boundary::OSC_START),
                ..Default::default()
            });
        }
    }

    fn abort_upload(&mut self, terminal: &Terminal<'_, '_>) {
        if let Ok(screen) = terminal.active_screen() {
            self.screens[usize::from(screen == Screen::Alternate)].upload = None;
        }
    }

    fn finish(
        &mut self,
        terminal: &mut Terminal<'_, '_>,
        body: Vec<u8>,
        terminated: bool,
        reply: &impl Fn(&[u8]),
    ) {
        if !self.enabled || !terminated || !body.starts_with(b"G") {
            terminal.vt_write(b"!");
            self.abort_upload(terminal);
            return;
        }
        let Ok(screen) = terminal.active_screen() else {
            return;
        };
        let budget = &mut self.screens[usize::from(screen == Screen::Alternate)];
        let Some(command) = budget.complete(body) else {
            return;
        };
        let Some((controls, payload)) = Controls::parse(&command) else {
            return;
        };
        if controls.get(b'e').is_some() {
            if let Some(response) = controls.feature_reply() {
                reply(response.as_bytes());
            }
            return;
        }
        if !controls.allowed(payload) {
            return;
        }
        if !budget.reserve(terminal, &controls).unwrap_or(false) {
            // Tiny anonymous images and frames can exhaust metadata without
            // exhausting pixel bytes. Evict atomically and allow a fresh upload.
            if configure(terminal, false).is_ok() && configure(terminal, true).is_ok() {
                self.screens = Default::default();
            }
            return;
        }
        terminal.vt_write(&command);
    }
}

struct Upload {
    body: Vec<u8>,
    action: u8,
    quiet: usize,
    gap_bytes: usize,
    control: Vec<u8>,
}

impl Upload {
    // Ghostty already processed these bytes. tmux can redraw between APCs,
    // even across multiple reads. Keep only the current incomplete control
    // and count the entire gap through the next two-byte APC introducer.
    fn accepts_gap(&mut self, bytes: &[u8]) -> bool {
        for &byte in bytes {
            self.gap_bytes += 1;
            if self.gap_bytes > GAP_LIMIT + 2 {
                return false;
            }
            self.control.push(byte);
            match self.control.as_slice() {
                b"\x1b" | b"\x1b(" | b"\x1b[" => continue,
                b"\x1b_" => self.gap_bytes = 0,
                b"\x1b(B" => {}
                [0x1b, b'[', .., 0x20..=0x3f] => continue,
                [0x1b, b'[', params @ .., end] if redraw_csi(params, *end) => {}
                _ => return false,
            }
            self.control.clear();
        }
        true
    }
}

fn redraw_csi(params: &[u8], end: u8) -> bool {
    match end {
        // Cursor movement, attributes and reports.
        b'A'..=b'I' | b'Z' | b'`' | b'a' | b'c'..=b'f' | b'm' | b'n' => true,
        // A single cursor or mouse mode. Never accept a list or screen switch.
        b'h' | b'l' => matches!(
            params,
            b"?12" | b"?25" | b"?1000" | b"?1002" | b"?1003" | b"?1006"
        ),
        // DECSTBM takes two rows here. Private CSI ? ... r restores modes.
        b'r' => {
            let row = |s: &[u8]| (1..=5).contains(&s.len()) && s.iter().all(u8::is_ascii_digit);
            let mut rows = params.split(|&byte| byte == b';');
            rows.next().is_some_and(row) && rows.next().is_some_and(row) && rows.next().is_none()
        }
        _ => false,
    }
}

#[derive(Default)]
struct ImageBudget {
    upload: Option<Upload>,
    /// Objects counted per image ID: the image and each frame added to it.
    ids: HashMap<u32, usize>,
    /// Images without an ID. They cannot be looked up later.
    additional: usize,
    placements: usize,
}

impl ImageBudget {
    // Never leave an unbounded partial load inside the native decoder. Each
    // screen has at most one upload. Reassemble the encoded direct payload
    // and issue the first header once at the final APC boundary.
    fn complete(&mut self, mut body: Vec<u8>) -> Option<Vec<u8>> {
        let previous = self.upload.take();
        let (controls, payload) = Controls::parse(&body)?;
        let more = controls.get(b'm') == Some("1");
        if controls.get(b'e').is_some() {
            self.upload = previous;
            return Some(body);
        }
        if !matches!(controls.action(), "t" | "T" | "f") {
            return (!more).then_some(body);
        }
        let action = controls.action().as_bytes()[0];
        let quiet = controls.get(b'q').unwrap_or("0");
        if !matches!(quiet, "0" | "1" | "2") {
            return None;
        }
        if let Some(mut upload) = previous {
            if !controls
                .fields
                .keys()
                .all(|key| matches!(*key, b'm' | b'q' | b'a'))
                || (controls.get(b'a').is_some() && action != upload.action)
                || upload.body.len() + payload.len() > ENCODED_LIMIT + 512
            {
                return None;
            }
            if quiet != "0" {
                upload.body[upload.quiet] = quiet.as_bytes()[0];
            }
            upload.body.extend_from_slice(payload);
            if !more {
                return Some(upload.body);
            }
            self.upload = Some(upload);
        } else if more {
            // Reserve a single quiet flag in the header. Reuse m=1's slot
            // if necessary, so a later q never shifts a large payload.
            // The first chunk may carry the header alone.
            let end = body.iter().position(|&b| b == b';').unwrap_or_else(|| {
                body.push(b';');
                body.len() - 1
            });
            let header = &body[..end];
            let index = header.windows(3).position(|w| w == b"m=1")?;
            let quiet = header.windows(2).position(|w| w == b"q=");
            body[index + 2] = b'0';
            if quiet.is_none() {
                body[index] = b'q';
            }
            self.upload = Some(Upload {
                body,
                action,
                quiet: quiet.unwrap_or(index) + 2,
                gap_bytes: 0,
                control: Vec::new(),
            });
        } else {
            return Some(body);
        }
        None
    }

    fn objects(&self) -> usize {
        self.additional + self.ids.values().sum::<usize>()
    }

    fn reserve(
        &mut self,
        terminal: &Terminal<'_, '_>,
        controls: &Controls<'_>,
    ) -> Result<bool, Error> {
        let action = controls.action();
        let id = controls.number(b'i');
        let known = self.ids.get(&id).copied().unwrap_or(0);
        // Editing an existing frame in place costs nothing.
        let extra = match action {
            "t" | "T" => known == 0,
            "f" => !(1..=known.max(1)).contains(&(controls.number(b'r') as usize)),
            _ => false,
        };
        if extra && self.objects() >= MAX_IMAGES {
            let storage = terminal.kitty_graphics()?;
            self.ids.retain(|id, _| storage.image(*id).is_some());
            // Anonymous image IDs are not enumerable. At the ceiling,
            // distinguish a cleared screen from actual metadata pressure.
            if self.ids.is_empty() && self.additional != 0 {
                let memory = terminal.memory_usage()?;
                let active = if terminal.active_screen()? == Screen::Alternate {
                    memory.alternate
                } else {
                    memory.primary
                };
                if active.image_bytes == 0 {
                    self.additional = 0;
                }
            }
            if self.objects() >= MAX_IMAGES {
                return Ok(false);
            }
        }
        if extra && id == 0 {
            self.additional += 1;
        } else if extra {
            *self.ids.entry(id).or_insert(0) += 1;
        }
        if matches!(action, "T" | "p") {
            if self.placements >= MAX_PLACEMENTS {
                let storage = terminal.kitty_graphics()?;
                let mut iterator = PlacementIterator::new()?;
                let mut placements = iterator.update(&storage)?;
                self.placements = 0;
                while placements.next().is_some() {
                    self.placements += 1;
                    if self.placements >= MAX_PLACEMENTS {
                        return Ok(false);
                    }
                }
            }
            self.placements += 1;
        }
        Ok(true)
    }
}

/// Resource admission only. Ghostty decides protocol validity, responses,
/// cursor movement, screen ownership, cropping and frame composition.
struct Controls<'a> {
    fields: HashMap<u8, &'a str>,
}

impl<'a> Controls<'a> {
    fn parse(body: &'a [u8]) -> Option<(Self, &'a [u8])> {
        let mut parts = body.get(1..)?.splitn(2, |&b| b == b';');
        let header = parts.next()?;
        if header.len() > 510 {
            return None;
        }
        let mut fields = HashMap::new();
        for field in std::str::from_utf8(header).ok()?.split(',') {
            let (key, value) = field.split_once('=')?;
            let [key] = key.as_bytes() else { return None };
            // Kitty values are one letter or signed/unsigned decimal. Keep
            // the control grammar unambiguous when joining m=1 payloads.
            let letter = matches!(value.as_bytes(), [v] if v.is_ascii_alphabetic());
            if !key.is_ascii_alphabetic()
                || !(letter || value.parse::<u32>().is_ok() || value.parse::<i32>().is_ok())
                || fields.insert(*key, value).is_some()
            {
                return None;
            }
        }
        let controls = Self { fields };
        let feature = controls.get(b'e').is_some();
        if (feature && controls.action() != "q")
            || (!feature && !matches!(controls.get(b'm'), None | Some("0" | "1")))
            || controls
                .get(b'i')
                .is_some_and(|id| id.parse::<u32>().is_err())
        {
            return None;
        }
        Some((controls, parts.next().unwrap_or_default()))
    }

    fn get(&self, key: u8) -> Option<&str> {
        self.fields.get(&key).copied()
    }

    fn action(&self) -> &str {
        self.get(b'a').unwrap_or("t")
    }

    fn number(&self, key: u8) -> u32 {
        self.get(key).map_or(0, |v| v.parse().unwrap_or(u32::MAX))
    }

    // Ghostty treats e= queries as uploads. They are out-of-band probes:
    // report supported, non-default values without interpreting any payload.
    fn feature_reply(&self) -> Option<String> {
        let id = self.number(b'i');
        let quiet = self.number(b'q');
        if id == 0 || quiet >= 2 {
            return None;
        }
        if self.get(b'I').is_some() {
            return Some(format!(
                "\x1b_Gi={id};EINVAL: conflicting image identifiers\x1b\\"
            ));
        }
        if quiet != 0 {
            return None;
        }
        let action = self.get(b'e')?;
        // Direct transfer is the default and the only enabled medium.
        // File offsets, sizes and alternate media are never advertised.
        let keys = match action {
            "t" | "q" => "ofsvN",
            "T" => "ofsvNpxywhXYcrCUzPQHV",
            "p" => "pxywhXYcrCUzPQHV",
            "f" => "ofsvNxycrzXY",
            "a" => "svrcz",
            "c" => "rcxywhXYC",
            "d" => "dpxyrz",
            _ => return Some(format!("\x1b_Gi={id};OK\x1b\\")),
        };
        let mut response = format!("\x1b_Gi={id},e={action}");
        for key in keys.bytes() {
            let Some(value) = self.get(key) else { continue };
            let supported = match key {
                b'o' => value == "z",
                b'f' => matches!(value, "24" | "100"),
                b'N' | b'C' | b'U' => value == "1",
                b'X' if action == "f" => value == "1",
                b'd' => matches!(value.as_bytes(), [v] if b"AiInNcCfFpPqQrRxXyYzZ".contains(v)),
                b'z' | b'H' | b'V' => value.parse::<i32>().is_ok_and(|v| v != 0),
                b's' if action == "a" => (1..=3).contains(&self.number(key)),
                b's' | b'v' if action != "a" => (1..=4096).contains(&self.number(key)),
                b'c' | b'r' if matches!(action, "T" | "p") => {
                    (1..=1024).contains(&self.number(key))
                }
                _ => value.parse::<u32>().is_ok_and(|v| v != 0),
            };
            if supported {
                response.push(',');
                response.push(char::from(key));
                response.push('=');
                response.push_str(value);
            }
        }
        response.push_str(";OK\x1b\\");
        Some(response)
    }

    fn allowed(&self, payload: &[u8]) -> bool {
        if matches!(self.action(), "p" | "T")
            && (self.number(b'c') > 1024 || self.number(b'r') > 1024)
        {
            return false;
        }
        match self.action() {
            "d" | "a" | "c" | "p" => return payload.is_empty(),
            "T" | "t" | "f" | "q" => (),
            _ => return false,
        }
        let (w, h) = (self.number(b's'), self.number(b'v'));
        if payload.len() > ENCODED_LIMIT || rgba_len(w.max(1), h.max(1)).is_none() {
            return false;
        }
        match self.get(b'o') {
            None => true,
            Some("z") => {
                let Ok(input) = STANDARD.decode(payload) else {
                    return false;
                };
                // Preflight into a sink, never an image-sized second buffer.
                // Let Ghostty consume and validate the original compressed data.
                let limit = if self.get(b'f') == Some("100") {
                    IMAGE_LIMIT
                } else {
                    rgba_len(w, h).unwrap_or(IMAGE_LIMIT)
                } as u64;
                let mut decoder = ZlibDecoder::new(input.as_slice()).take(limit + 1);
                io::copy(&mut decoder, &mut io::sink()).is_ok_and(|n| n <= limit)
            }
            _ => false,
        }
    }
}

/// Keep the last published pixels available to the IPC consumer while the
/// next synchronized update is being written. No off-screen asset history.
type Assets = HashMap<(u32, u64), Bytes>;
pub(super) struct FrameGraphics {
    iterator: ImageIterator<'static>,
    published: Assets,
    pending: Assets,
    pub cell_size: (u32, u32),
}

impl FrameGraphics {
    pub fn new() -> Result<Self, Error> {
        Ok(Self {
            iterator: ImageIterator::new()?,
            published: Assets::new(),
            pending: Assets::new(),
            cell_size: (1, 1),
        })
    }

    pub fn clear(&mut self) {
        self.pending.clear();
        self.published.clear();
    }

    pub fn publish(&mut self) {
        std::mem::swap(&mut self.pending, &mut self.published);
        self.pending.clear();
    }

    pub fn image(&self, id: u32, generation: u64) -> Option<Bytes> {
        self.published.get(&(id, generation)).cloned()
    }

    pub fn capture(
        &mut self,
        terminal: &Terminal<'static, '_>,
        render: &RenderSnapshot<'static, '_>,
        output: &mut Snapshot,
    ) -> Result<(), Error> {
        self.pending.clear();
        if terminal.kitty_image_storage_limit()? == 0 {
            return Ok(());
        }
        let storage = terminal.kitty_graphics()?;
        let mut placements = self.iterator.update(render)?;
        let mut remaining = STORAGE;
        for _ in 0..MAX_PLACEMENTS {
            let Some(p) = placements.next() else { break };
            if !matches!(p.protocol(), Ok(ImageProtocol::Kitty)) {
                continue;
            }
            let id = p.image_id()?;
            let Some(image) = storage.image(id) else {
                continue;
            };
            let generation = p.image_generation()?;
            let mut placement = ImagePlacement {
                id,
                generation,
                width: image.width()?,
                height: image.height()?,
                layer: match p.layer()? {
                    ImageLayer::BelowBackground => 0,
                    ImageLayer::BelowText => 1,
                    ImageLayer::AboveText => 2,
                },
                z: p.z()?,
                col: p.viewport_col()?,
                row: p.viewport_row()?,
                offset_x: p.cell_offset_x()?,
                offset_y: p.cell_offset_y()?,
                pixel_width: p.pixel_width()?,
                pixel_height: p.pixel_height()?,
                source_x: p.source_x()?,
                source_y: p.source_y()?,
                source_width: p.source_width()?,
                source_height: p.source_height()?,
                placement_id: p.kitty_placement_id()?.unwrap_or(0),
            };
            if p.kitty_kind()? == Some(KittyPlacementKind::Virtual)
                && placement.width != 0
                && placement.height != 0
            {
                // Ghostty reports one crop per placeholder row. A visible
                // fraction of a texel can round to zero pixels or start one
                // past the edge, e.g. a 1px image enlarged to four rows.
                // Keep its destination and sample the nearest valid texel.
                placement.source_x = placement.source_x.min(placement.width - 1);
                placement.source_y = placement.source_y.min(placement.height - 1);
                placement.source_width = placement
                    .source_width
                    .clamp(1, placement.width - placement.source_x);
                placement.source_height = placement
                    .source_height
                    .clamp(1, placement.height - placement.source_y);
            }
            if !placement.valid() || generation != image.generation()? {
                continue;
            }
            let key = (id, generation);
            if let std::collections::hash_map::Entry::Vacant(slot) = self.pending.entry(key) {
                let Some(len) = rgba_len(placement.width, placement.height) else {
                    continue;
                };
                if len > remaining {
                    continue;
                }
                let pixels = match self.published.get(&key) {
                    Some(bytes) => bytes.clone(),
                    None => {
                        let Some(bytes) = rgba(&image, len)? else {
                            continue;
                        };
                        bytes
                    }
                };
                remaining -= len;
                slot.insert(pixels);
            }
            output.images.push(placement);
        }
        if !output.images.is_empty() {
            (output.cell_width, output.cell_height) = self.cell_size;
            output.images.sort_by_key(|image| (image.layer, image.z));
        }
        Ok(())
    }
}

fn rgba(image: &Image<'_>, len: usize) -> Result<Option<Bytes>, Error> {
    let Some(data) = image.data()? else {
        return Ok(None);
    };
    let channels = match image.format()? {
        ImageFormat::Rgba if data.len() == len => return Ok(Some(Bytes::copy_from_slice(data))),
        ImageFormat::Rgb => 3,
        ImageFormat::GrayAlpha => 2,
        ImageFormat::Gray => 1,
        _ => return Ok(None),
    };
    if data.len() != len / 4 * channels {
        return Ok(None);
    }
    let mut result = Vec::with_capacity(len);
    for pixel in data.chunks_exact(channels) {
        let rgba = match pixel {
            [r, g, b] => [*r, *g, *b, 255],
            [v, a] => [*v, *v, *v, *a],
            [v] => [*v, *v, *v, 255],
            _ => return Ok(None),
        };
        result.extend_from_slice(&rgba);
    }
    Ok(Some(result.into()))
}
