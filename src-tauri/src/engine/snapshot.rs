//! Versioned binary frames exchanged between the terminal actor and the canvas.
//!
//! Little-endian v2 keeps the 96-byte header, cells, row metadata and sparse
//! grapheme section. Words 21–23 hold placement count and device cell size.
//! A complete placement list follows the graphemes. Pixel data is fetched
//! separately by session, image ID and opaque generation.

/// Snapshot magic: the bytes `s`, `h`, `i`, `t` read little-endian.
pub const MAGIC: u32 = u32::from_le_bytes(*b"shit");
/// Text-only frames keep the byte-for-byte classic contract.
const TEXT_VERSION: u32 = 1;
/// Current graphics snapshot format version.
pub const VERSION: u32 = 2;
/// Header size in bytes.
pub const HEADER_LEN: usize = 24 * std::mem::size_of::<u32>();
/// Cell size in bytes.
pub const CELL_LEN: usize = 16;
/// Row metadata size in bytes.
pub const ROW_LEN: usize = 4;
/// Cell color meaning "use the frame default".
pub const DEFAULT_COLOR: u32 = u32::MAX;
/// Defensive dimension cap.
pub const MAX_DIM: u16 = 1024;
const IMAGE_LEN: usize = 18 * 4;
pub const MAX_PLACEMENTS: usize = 512;
pub const MAX_IMAGE_BYTES: usize = 16 * 1024 * 1024;

// Cell flag bits. Mirrored in `src/terminal/snapshot.ts`.
pub const FLAG_BOLD: u16 = 1 << 0;
pub const FLAG_DIM: u16 = 1 << 1;
pub const FLAG_ITALIC: u16 = 1 << 2;
pub const FLAG_UNDERLINE: u16 = 1 << 3;
pub const FLAG_BLINK: u16 = 1 << 4;
pub const FLAG_REVERSE: u16 = 1 << 5;
pub const FLAG_HIDDEN: u16 = 1 << 6;
pub const FLAG_STRIKE: u16 = 1 << 7;
pub const FLAG_OVERLINE: u16 = 1 << 8;
pub const FLAG_UNDERLINE_DOUBLE: u16 = 1 << 9;
pub const FLAG_UNDERLINE_CURLY: u16 = 1 << 10;
pub const FLAG_UNDERLINE_DOTTED: u16 = 1 << 11;
pub const FLAG_UNDERLINE_DASHED: u16 = 1 << 12;
pub const FLAG_WIDE: u16 = 1 << 13;
pub const FLAG_SPACER_TAIL: u16 = 1 << 14;
pub const FLAG_SPACER_HEAD: u16 = 1 << 15;

// Row flag bits.
pub const ROW_DIRTY: u32 = 1 << 0;
pub const ROW_WRAPPED: u32 = 1 << 1;
pub const ROW_WRAP_CONTINUATION: u32 = 1 << 2;
pub const ROW_PROMPT: u32 = 1 << 3;
pub const ROW_PROMPT_CONTINUATION: u32 = 1 << 4;

const FRAME_CURSOR_VISIBLE: u32 = 1 << 0;
const FRAME_ALT_SCREEN: u32 = 1 << 1;
const FRAME_MOUSE_TRACKING: u32 = 1 << 2;
const FRAME_FULL_DAMAGE: u32 = 1 << 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
#[repr(u32)]
pub enum CursorStyle {
    #[default]
    Block = 0,
    Bar = 1,
    Underline = 2,
    BlockHollow = 3,
}

impl CursorStyle {
    fn decode(value: u32) -> Result<Self, DecodeError> {
        match value {
            0 => Ok(Self::Block),
            1 => Ok(Self::Bar),
            2 => Ok(Self::Underline),
            3 => Ok(Self::BlockHollow),
            _ => Err(DecodeError::InvalidLayout("invalid cursor style")),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cell {
    /// Base Unicode codepoint; zero means no text.
    pub cp: u32,
    /// `0x00RRGGBB` or [`DEFAULT_COLOR`].
    pub fg: u32,
    /// `0x00RRGGBB` or [`DEFAULT_COLOR`].
    pub bg: u32,
    /// Bitwise OR of the `FLAG_*` constants.
    pub flags: u16,
}

impl Cell {
    pub const BLANK: Self = Self {
        cp: 0,
        fg: DEFAULT_COLOR,
        bg: DEFAULT_COLOR,
        flags: 0,
    };
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct RowMeta {
    pub flags: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GraphemeExtra {
    pub cell_index: u32,
    /// Codepoints following the base codepoint stored in the cell.
    pub codepoints: Vec<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ImagePlacement {
    pub id: u32,
    pub generation: u64,
    pub width: u32,
    pub height: u32,
    /// Below cell backgrounds, below text, or above text, in paint order.
    pub layer: u32,
    pub z: i32,
    pub col: i32,
    pub row: i32,
    pub offset_x: u32,
    pub offset_y: u32,
    pub pixel_width: u32,
    pub pixel_height: u32,
    pub source_x: u32,
    pub source_y: u32,
    pub source_width: u32,
    pub source_height: u32,
    pub placement_id: u32,
}

impl ImagePlacement {
    pub(super) fn valid(&self) -> bool {
        self.id != 0
            && self.layer <= 2
            && (1..=4096).contains(&self.width)
            && (1..=4096).contains(&self.height)
            && self.width * self.height * 4 <= MAX_IMAGE_BYTES as u32
            && (1..=65536).contains(&self.pixel_width)
            && (1..=65536).contains(&self.pixel_height)
            && self.source_width > 0
            && self.source_height > 0
            && self.source_x.saturating_add(self.source_width) <= self.width
            && self.source_y.saturating_add(self.source_height) <= self.height
    }

    fn words(self) -> [u32; 18] {
        [
            self.id,
            self.generation as u32,
            (self.generation >> 32) as u32,
            self.width,
            self.height,
            self.layer,
            self.z as u32,
            self.col as u32,
            self.row as u32,
            self.offset_x,
            self.offset_y,
            self.pixel_width,
            self.pixel_height,
            self.source_x,
            self.source_y,
            self.source_width,
            self.source_height,
            self.placement_id,
        ]
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Snapshot {
    pub sequence: u64,
    pub cols: u16,
    pub rows: u16,
    pub cursor_x: u16,
    pub cursor_y: u16,
    pub cursor_visible: bool,
    pub cursor_style: CursorStyle,
    pub alt_screen: bool,
    pub mouse_tracking: bool,
    pub full_damage: bool,
    pub default_bg: u32,
    pub default_fg: u32,
    pub scroll_y: u32,
    /// Total rows in the scrollable area (scrollback plus the screen).
    pub scroll_total: u32,
    pub cells: Vec<Cell>,
    pub row_meta: Vec<RowMeta>,
    pub grapheme_extras: Vec<GraphemeExtra>,
    pub cell_width: u32,
    pub cell_height: u32,
    pub images: Vec<ImagePlacement>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DecodeError {
    BadMagic(u32),
    UnsupportedVersion(u32),
    Truncated { expected: usize, got: usize },
    BadDimensions { cols: u16, rows: u16 },
    InvalidLayout(&'static str),
    InvalidCodepoint(u32),
}

impl std::fmt::Display for DecodeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::BadMagic(magic) => write!(f, "bad snapshot magic: {magic:#x}"),
            Self::UnsupportedVersion(version) => {
                write!(f, "unsupported snapshot version: {version}")
            }
            Self::Truncated { expected, got } => {
                write!(
                    f,
                    "truncated snapshot: expected {expected} bytes, got {got}"
                )
            }
            Self::BadDimensions { cols, rows } => {
                write!(f, "bad snapshot dimensions: {cols}x{rows}")
            }
            Self::InvalidLayout(message) => write!(f, "invalid snapshot layout: {message}"),
            Self::InvalidCodepoint(codepoint) => {
                write!(f, "invalid Unicode codepoint: {codepoint:#x}")
            }
        }
    }
}

impl std::error::Error for DecodeError {}

impl Snapshot {
    /// A blank, fully damaged snapshot.
    pub fn new(cols: u16, rows: u16) -> Self {
        Self {
            sequence: 0,
            cols,
            rows,
            cursor_x: 0,
            cursor_y: 0,
            cursor_visible: true,
            cursor_style: CursorStyle::Block,
            alt_screen: false,
            mouse_tracking: false,
            full_damage: true,
            default_bg: 0x000A_0A0A,
            default_fg: 0x00E7_E0D2,
            scroll_y: 0,
            scroll_total: u32::from(rows),
            cells: vec![Cell::BLANK; usize::from(cols) * usize::from(rows)],
            row_meta: vec![RowMeta { flags: ROW_DIRTY }; usize::from(rows)],
            grapheme_extras: Vec::new(),
            cell_width: 0,
            cell_height: 0,
            images: Vec::new(),
        }
    }

    /// Replace one visible cell with a complete grapheme cluster.
    pub fn put_grapheme(
        &mut self,
        row: u16,
        col: u16,
        grapheme: &[char],
        fg: u32,
        bg: u32,
        flags: u16,
    ) {
        let index = usize::from(row) * usize::from(self.cols) + usize::from(col);
        let Some(cell) = self.cells.get_mut(index) else {
            return;
        };

        self.grapheme_extras
            .retain(|extra| extra.cell_index as usize != index);
        cell.cp = grapheme.first().copied().map_or(0, u32::from);
        cell.fg = fg;
        cell.bg = bg;
        cell.flags = flags;
        if grapheme.len() > 1 {
            self.grapheme_extras.push(GraphemeExtra {
                cell_index: index as u32,
                codepoints: grapheme[1..].iter().copied().map(u32::from).collect(),
            });
            self.grapheme_extras
                .sort_unstable_by_key(|extra| extra.cell_index);
        }
    }

    /// Return the complete grapheme cluster for one visible cell.
    pub fn grapheme_at(&self, cell_index: usize) -> Result<Vec<char>, DecodeError> {
        let cell = self
            .cells
            .get(cell_index)
            .ok_or(DecodeError::InvalidLayout("cell index out of bounds"))?;
        if cell.cp == 0 {
            return Ok(Vec::new());
        }
        let mut chars =
            vec![char::from_u32(cell.cp).ok_or(DecodeError::InvalidCodepoint(cell.cp))?];
        if let Some(extra) = self
            .grapheme_extras
            .iter()
            .find(|extra| extra.cell_index as usize == cell_index)
        {
            for &codepoint in &extra.codepoints {
                chars.push(
                    char::from_u32(codepoint).ok_or(DecodeError::InvalidCodepoint(codepoint))?,
                );
            }
        }
        Ok(chars)
    }

    /// Write text at (`row`, `col`) with `fg`; clips on overflow.
    fn put(&mut self, row: u16, col: u16, text: &str, fg: u32) {
        for (offset, ch) in text.chars().enumerate() {
            let target_col = usize::from(col) + offset;
            if target_col >= usize::from(self.cols) {
                break;
            }
            self.put_grapheme(row, target_col as u16, &[ch], fg, DEFAULT_COLOR, 0);
        }
    }

    pub fn demo() -> Self {
        let mut snapshot = Self::new(48, 20);
        let cyan = 0x0022_D3EE;
        let green = 0x004A_DE80;
        let gray = 0x008B_8494;
        snapshot.put(1, 2, "shitty - Ghostty terminal", cyan);
        snapshot.put(3, 2, "VT core   : libghostty-vt", green);
        snapshot.put(4, 2, "SSH       : russh", green);
        snapshot.put(5, 2, "renderer  : binary canvas grid", green);
        snapshot.put(7, 2, "MVP: correct shells and TUIs first", gray);
        snapshot.put_grapheme(9, 2, &['e', '\u{301}'], cyan, DEFAULT_COLOR, 0);
        snapshot.put(9, 4, "Unicode ready", cyan);
        snapshot.cursor_x = 2;
        snapshot.cursor_y = 11;
        snapshot
    }

    pub fn encode(&self) -> Vec<u8> {
        let cell_count = usize::from(self.cols) * usize::from(self.rows);
        let cells_offset = HEADER_LEN;
        let rows_offset = cells_offset + cell_count * CELL_LEN;
        let extras_offset = rows_offset + usize::from(self.rows) * ROW_LEN;
        let extras_len = 4 + self
            .grapheme_extras
            .iter()
            .map(|extra| 8 + extra.codepoints.len() * 4)
            .sum::<usize>();
        let mut output =
            Vec::with_capacity(extras_offset + extras_len + self.images.len() * IMAGE_LEN);
        let mut frame_flags = 0;
        frame_flags |= u32::from(self.cursor_visible) * FRAME_CURSOR_VISIBLE;
        frame_flags |= u32::from(self.alt_screen) * FRAME_ALT_SCREEN;
        frame_flags |= u32::from(self.mouse_tracking) * FRAME_MOUSE_TRACKING;
        frame_flags |= u32::from(self.full_damage) * FRAME_FULL_DAMAGE;
        let header: [u32; 24] = [
            MAGIC,
            if self.images.is_empty() {
                TEXT_VERSION
            } else {
                VERSION
            },
            HEADER_LEN as u32,
            self.sequence as u32,
            (self.sequence >> 32) as u32,
            u32::from(self.cols),
            u32::from(self.rows),
            u32::from(self.cursor_x),
            u32::from(self.cursor_y),
            frame_flags,
            self.cursor_style as u32,
            self.default_bg,
            self.default_fg,
            self.scroll_y,
            cells_offset as u32,
            rows_offset as u32,
            extras_offset as u32,
            extras_len as u32,
            CELL_LEN as u32,
            ROW_LEN as u32,
            self.scroll_total,
            self.images.len() as u32,
            self.cell_width,
            self.cell_height,
        ];
        for word in header {
            output.extend_from_slice(&word.to_le_bytes());
        }
        for cell in &self.cells {
            output.extend_from_slice(&cell.cp.to_le_bytes());
            output.extend_from_slice(&cell.fg.to_le_bytes());
            output.extend_from_slice(&cell.bg.to_le_bytes());
            output.extend_from_slice(&cell.flags.to_le_bytes());
            output.extend_from_slice(&0u16.to_le_bytes());
        }
        for row in &self.row_meta {
            output.extend_from_slice(&row.flags.to_le_bytes());
        }
        output.extend_from_slice(&(self.grapheme_extras.len() as u32).to_le_bytes());
        for extra in &self.grapheme_extras {
            output.extend_from_slice(&extra.cell_index.to_le_bytes());
            output.extend_from_slice(&(extra.codepoints.len() as u32).to_le_bytes());
            for codepoint in &extra.codepoints {
                output.extend_from_slice(&codepoint.to_le_bytes());
            }
        }
        for image in &self.images {
            for word in image.words() {
                output.extend_from_slice(&word.to_le_bytes());
            }
        }
        output
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, DecodeError> {
        if bytes.len() < HEADER_LEN {
            return Err(DecodeError::Truncated {
                expected: HEADER_LEN,
                got: bytes.len(),
            });
        }
        let read_u32 = |offset: usize| -> u32 {
            u32::from_le_bytes(
                bytes[offset..offset + 4]
                    .try_into()
                    .expect("checked header"),
            )
        };
        let magic = read_u32(0);
        if magic != MAGIC {
            return Err(DecodeError::BadMagic(magic));
        }
        let version = read_u32(4);
        if version != VERSION && version != TEXT_VERSION {
            return Err(DecodeError::UnsupportedVersion(version));
        }
        if read_u32(8) as usize != HEADER_LEN {
            return Err(DecodeError::InvalidLayout("unexpected header length"));
        }
        let cols = u16::try_from(read_u32(20)).unwrap_or(0);
        let rows = u16::try_from(read_u32(24)).unwrap_or(0);
        if cols == 0 || rows == 0 || cols > MAX_DIM || rows > MAX_DIM {
            return Err(DecodeError::BadDimensions { cols, rows });
        }
        let cell_count = usize::from(cols) * usize::from(rows);
        let cells_offset = read_u32(56) as usize;
        let rows_offset = read_u32(60) as usize;
        let extras_offset = read_u32(64) as usize;
        let extras_len = read_u32(68) as usize;
        if read_u32(72) as usize != CELL_LEN || read_u32(76) as usize != ROW_LEN {
            return Err(DecodeError::InvalidLayout("unexpected record length"));
        }
        let expected_rows_offset = HEADER_LEN + cell_count * CELL_LEN;
        let expected_extras_offset = expected_rows_offset + usize::from(rows) * ROW_LEN;
        if cells_offset != HEADER_LEN
            || rows_offset != expected_rows_offset
            || extras_offset != expected_extras_offset
        {
            return Err(DecodeError::InvalidLayout("non-contiguous sections"));
        }
        let image_count = read_u32(84) as usize;
        let cell_width = read_u32(88);
        let cell_height = read_u32(92);
        if (version == TEXT_VERSION && (image_count != 0 || cell_width != 0 || cell_height != 0))
            || image_count > MAX_PLACEMENTS
            || (image_count > 0 && (cell_width == 0 || cell_height == 0))
        {
            return Err(DecodeError::InvalidLayout("invalid image header"));
        }
        let images_offset = extras_offset
            .checked_add(extras_len)
            .ok_or(DecodeError::InvalidLayout("frame length overflow"))?;
        let expected = images_offset
            .checked_add(image_count * IMAGE_LEN)
            .ok_or(DecodeError::InvalidLayout("frame length overflow"))?;
        if bytes.len() != expected {
            return Err(DecodeError::Truncated {
                expected,
                got: bytes.len(),
            });
        }

        let mut cells = Vec::with_capacity(cell_count);
        for index in 0..cell_count {
            let offset = cells_offset + index * CELL_LEN;
            cells.push(Cell {
                cp: u32::from_le_bytes(bytes[offset..offset + 4].try_into().unwrap()),
                fg: u32::from_le_bytes(bytes[offset + 4..offset + 8].try_into().unwrap()),
                bg: u32::from_le_bytes(bytes[offset + 8..offset + 12].try_into().unwrap()),
                flags: u16::from_le_bytes(bytes[offset + 12..offset + 14].try_into().unwrap()),
            });
        }
        let mut row_meta = Vec::with_capacity(usize::from(rows));
        for row in 0..usize::from(rows) {
            let offset = rows_offset + row * ROW_LEN;
            row_meta.push(RowMeta {
                flags: u32::from_le_bytes(bytes[offset..offset + 4].try_into().unwrap()),
            });
        }
        if extras_len < 4 {
            return Err(DecodeError::InvalidLayout("missing grapheme record count"));
        }
        let record_count = read_word(bytes, extras_offset)? as usize;
        if record_count > cell_count {
            return Err(DecodeError::InvalidLayout("too many grapheme records"));
        }
        let mut grapheme_extras = Vec::with_capacity(record_count);
        let mut offset = extras_offset + 4;
        for _ in 0..record_count {
            if offset + 8 > images_offset {
                return Err(DecodeError::InvalidLayout("truncated grapheme record"));
            }
            let cell_index = read_word(bytes, offset)?;
            let count = read_word(bytes, offset + 4)? as usize;
            offset += 8;
            if cell_index as usize >= cell_count || count > (images_offset - offset) / 4 {
                return Err(DecodeError::InvalidLayout("invalid grapheme record"));
            }
            let mut codepoints = Vec::with_capacity(count);
            for _ in 0..count {
                codepoints.push(read_word(bytes, offset)?);
                offset += 4;
            }
            grapheme_extras.push(GraphemeExtra {
                cell_index,
                codepoints,
            });
        }
        if offset != images_offset {
            return Err(DecodeError::InvalidLayout("trailing grapheme data"));
        }
        let mut images = Vec::with_capacity(image_count);
        for start in (images_offset..expected).step_by(IMAGE_LEN) {
            let word = |n: usize| read_u32(start + n * 4);
            let image = ImagePlacement {
                id: word(0),
                generation: u64::from(word(1)) | (u64::from(word(2)) << 32),
                width: word(3),
                height: word(4),
                layer: word(5),
                z: word(6) as i32,
                col: word(7) as i32,
                row: word(8) as i32,
                offset_x: word(9),
                offset_y: word(10),
                pixel_width: word(11),
                pixel_height: word(12),
                source_x: word(13),
                source_y: word(14),
                source_width: word(15),
                source_height: word(16),
                placement_id: word(17),
            };
            if !image.valid() {
                return Err(DecodeError::InvalidLayout("invalid image placement"));
            }
            images.push(image);
        }
        let frame_flags = read_u32(36);
        Ok(Self {
            sequence: u64::from(read_u32(12)) | (u64::from(read_u32(16)) << 32),
            cols,
            rows,
            cursor_x: read_u32(28) as u16,
            cursor_y: read_u32(32) as u16,
            cursor_visible: frame_flags & FRAME_CURSOR_VISIBLE != 0,
            cursor_style: CursorStyle::decode(read_u32(40))?,
            alt_screen: frame_flags & FRAME_ALT_SCREEN != 0,
            mouse_tracking: frame_flags & FRAME_MOUSE_TRACKING != 0,
            full_damage: frame_flags & FRAME_FULL_DAMAGE != 0,
            default_bg: read_u32(44),
            default_fg: read_u32(48),
            scroll_y: read_u32(52),
            scroll_total: read_u32(80),
            cells,
            row_meta,
            grapheme_extras,
            cell_width,
            cell_height,
            images,
        })
    }
}

fn read_word(bytes: &[u8], offset: usize) -> Result<u32, DecodeError> {
    let word = bytes
        .get(offset..offset + 4)
        .ok_or(DecodeError::InvalidLayout("word outside frame"))?;
    Ok(u32::from_le_bytes(
        word.try_into().expect("four-byte slice"),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_format_is_version_two() {
        assert_eq!(VERSION, 2);
    }

    #[test]
    fn roundtrip_demo_snapshot() {
        let demo = Snapshot::demo();
        let decoded = Snapshot::decode(&demo.encode()).expect("demo snapshot decodes");
        assert_eq!(demo, decoded);
    }

    #[test]
    fn roundtrips_grapheme_clusters_and_wide_cells() {
        let mut snapshot = Snapshot::new(2, 1);
        snapshot.put_grapheme(
            0,
            0,
            &['e', '\u{301}'],
            DEFAULT_COLOR,
            DEFAULT_COLOR,
            FLAG_WIDE,
        );
        snapshot.cells[1].flags = FLAG_SPACER_TAIL;

        let decoded = Snapshot::decode(&snapshot.encode()).unwrap();

        assert_eq!(decoded.grapheme_at(0).unwrap(), vec!['e', '\u{301}']);
        assert_eq!(decoded.cells[0].flags, FLAG_WIDE);
        assert_eq!(decoded.cells[1].flags, FLAG_SPACER_TAIL);
    }

    #[test]
    fn roundtrip_minimal_grid() {
        let mut snapshot = Snapshot::new(2, 2);
        snapshot.cells[0] = Cell {
            cp: 'x' as u32,
            fg: 0x00FF_0000,
            bg: DEFAULT_COLOR,
            flags: FLAG_BOLD | FLAG_UNDERLINE,
        };
        snapshot.sequence = u64::from(u32::MAX) + 7;
        snapshot.cursor_x = 1;
        snapshot.cursor_y = 1;
        snapshot.cursor_style = CursorStyle::Bar;
        snapshot.alt_screen = true;
        snapshot.mouse_tracking = true;
        snapshot.scroll_y = 41;
        snapshot.scroll_total = 99;
        let decoded = Snapshot::decode(&snapshot.encode()).unwrap();
        assert_eq!(decoded, snapshot);
    }

    #[test]
    fn rejects_bad_magic() {
        let mut bytes = Snapshot::new(1, 1).encode();
        bytes[0] ^= 0xFF;
        assert!(matches!(
            Snapshot::decode(&bytes),
            Err(DecodeError::BadMagic(_))
        ));
    }

    #[test]
    fn rejects_truncated_payload() {
        let bytes = Snapshot::new(80, 24).encode();
        assert!(matches!(
            Snapshot::decode(&bytes[..bytes.len() - 1]),
            Err(DecodeError::Truncated { .. })
        ));
    }

    #[test]
    fn rejects_zero_dimensions() {
        let mut bytes = Snapshot::new(1, 1).encode();
        bytes[20..24].copy_from_slice(&0u32.to_le_bytes());
        bytes[24..28].copy_from_slice(&0u32.to_le_bytes());
        assert!(matches!(
            Snapshot::decode(&bytes),
            Err(DecodeError::BadDimensions { .. })
        ));
    }

    #[test]
    fn encoded_size_matches_layout() {
        let snapshot = Snapshot::new(80, 24);
        assert_eq!(
            snapshot.encode().len(),
            HEADER_LEN + 80 * 24 * CELL_LEN + 24 * ROW_LEN + 4
        );
    }
}
