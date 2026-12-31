//! Direct Kitty images only. Ghostty resolves placements against the actual
//! render state, including scrollback, relative and Unicode placements.

use std::collections::{HashMap, HashSet};
use std::io::{self, Read};
use std::sync::OnceLock;

use base64::{Engine, engine::general_purpose::STANDARD};
use bytes::Bytes;
use flate2::read::ZlibDecoder;
use libghostty_vt::alloc::Allocator;
use libghostty_vt::kitty::graphics::{Image, ImageFormat, PlacementIterator};
use libghostty_vt::render::{ImageIterator, ImageLayer, ImageProtocol, Snapshot as RenderSnapshot};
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
    screens: [ImageBudget; 2],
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

    pub fn write(&mut self, terminal: &mut Terminal<'_, '_>, mut bytes: &[u8]) {
        while !bytes.is_empty() {
            if let Some(mut body) = self.body.take() {
                let len = bytes
                    .iter()
                    .position(|byte| !(32..127).contains(byte))
                    .unwrap_or(bytes.len());
                if body.len() + len > APC_LIMIT {
                    // An unknown selector makes the rest of this string inert.
                    terminal.vt_write(b"!");
                    self.abort_upload(terminal);
                } else {
                    body.extend_from_slice(&bytes[..len]);
                    bytes = &bytes[len..];
                    let Some(&end) = bytes.first() else {
                        self.body = Some(body);
                        return;
                    };
                    if self.enabled && matches!(end, 0x1b | 0x9c) && body.starts_with(b"G") {
                        self.admit(terminal, body);
                    } else {
                        terminal.vt_write(b"!");
                        self.abort_upload(terminal);
                    }
                }
            }
            let Ok(Some(start)) = terminal.vt_write_until(bytes, Boundary::APC_START) else {
                return;
            };
            bytes = &bytes[start.consumed..];
            self.body = Some(Vec::new());
        }
    }

    fn abort_upload(&mut self, terminal: &Terminal<'_, '_>) {
        if let Ok(screen) = terminal.active_screen() {
            self.screens[usize::from(screen == Screen::Alternate)].upload = None;
        }
    }

    fn admit(&mut self, terminal: &mut Terminal<'_, '_>, body: Vec<u8>) {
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

#[derive(Default)]
struct ImageBudget {
    upload: Option<Vec<u8>>,
    ids: HashSet<u32>,
    additional: usize,
    placements: usize,
}

impl ImageBudget {
    // Never leave an unbounded partial load inside the native decoder. Each
    // screen has at most one upload. Reassemble the encoded direct payload
    // and issue the first header once with m=0 at the final APC boundary.
    fn complete(&mut self, mut body: Vec<u8>) -> Option<Vec<u8>> {
        let previous = self.upload.take();
        let (controls, payload) = Controls::parse(&body)?;
        let more = controls.get(b'm') == Some("1");
        if !matches!(controls.action(), "t" | "T" | "f") {
            if controls.action() != "d" {
                self.upload = previous;
            }
            return (!more).then_some(body);
        }
        if let Some(mut upload) = previous {
            if !controls
                .fields
                .keys()
                .all(|key| matches!(*key, b'm' | b'q' | b'a'))
                || upload.len() + payload.len() > ENCODED_LIMIT + 512
            {
                return None;
            }
            upload.extend_from_slice(payload);
            body = upload;
        } else if more {
            if !body.contains(&b';') {
                return None;
            }
            let index = body.windows(3).position(|w| w == b"m=1")?;
            body[index + 2] = b'0';
        }
        if more {
            self.upload = Some(body);
            None
        } else {
            Some(body)
        }
    }

    fn reserve(
        &mut self,
        terminal: &Terminal<'_, '_>,
        controls: &Controls<'_>,
    ) -> Result<bool, Error> {
        let action = controls.action();
        if matches!(action, "t" | "T") {
            let id = controls.number(b'i');
            if id == 0 {
                self.additional += 1;
            } else {
                self.ids.insert(id);
            }
        } else if action == "f" && controls.number(b'r') != 1 {
            self.additional += 1;
        }
        if self.ids.len() + self.additional > 1024 {
            let storage = terminal.kitty_graphics()?;
            self.ids.retain(|id| storage.image(*id).is_some());
            if self.ids.len() + self.additional >= 1024 {
                return Ok(false);
            }
            self.ids.insert(controls.number(b'i'));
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
        if !matches!(controls.get(b'm'), None | Some("0" | "1"))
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
            let placement = ImagePlacement {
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
