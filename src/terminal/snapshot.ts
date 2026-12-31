/** Mirrors `src-tauri/src/engine/snapshot.rs` snapshot format version 2. */

export const MAGIC = 0x74696873;
const TEXT_VERSION = 1;
export const VERSION = 2;
export const HEADER_LEN = 96;
export const CELL_LEN = 16;
export const ROW_LEN = 4;
const IMAGE_LEN = 18 * 4;
export const DEFAULT_COLOR = 0xffffffff;

export const FLAG_BOLD = 1 << 0;
export const FLAG_DIM = 1 << 1;
export const FLAG_ITALIC = 1 << 2;
export const FLAG_UNDERLINE = 1 << 3;
export const FLAG_BLINK = 1 << 4;
export const FLAG_REVERSE = 1 << 5;
export const FLAG_HIDDEN = 1 << 6;
export const FLAG_STRIKE = 1 << 7;
export const FLAG_OVERLINE = 1 << 8;
export const FLAG_UNDERLINE_DOUBLE = 1 << 9;
export const FLAG_UNDERLINE_CURLY = 1 << 10;
export const FLAG_UNDERLINE_DOTTED = 1 << 11;
export const FLAG_UNDERLINE_DASHED = 1 << 12;
export const FLAG_WIDE = 1 << 13;
export const FLAG_SPACER_TAIL = 1 << 14;
export const FLAG_SPACER_HEAD = 1 << 15;

export const ROW_DIRTY = 1 << 0;
export const ROW_WRAPPED = 1 << 1;
export const ROW_WRAP_CONTINUATION = 1 << 2;
export const ROW_PROMPT = 1 << 3;
export const ROW_PROMPT_CONTINUATION = 1 << 4;

const FRAME_CURSOR_VISIBLE = 1 << 0;
const FRAME_ALT_SCREEN = 1 << 1;
const FRAME_MOUSE_TRACKING = 1 << 2;
const FRAME_FULL_DAMAGE = 1 << 3;

export type CursorStyle = 0 | 1 | 2 | 3;

export class SnapshotDecodeError extends Error {}

export interface ImagePlacement {
  id: number;
  /** Decimal u64 string, including generations beyond Number precision. */
  generation: string;
  width: number;
  height: number;
  layer: 0 | 1 | 2;
  z: number;
  col: number;
  row: number;
  offsetX: number;
  offsetY: number;
  pixelWidth: number;
  pixelHeight: number;
  sourceX: number;
  sourceY: number;
  sourceWidth: number;
  sourceHeight: number;
  placementId: number;
}

function readPlacement(view: DataView, start: number): ImagePlacement {
  const word = (n: number) => view.getUint32(start + n * 4, true);
  const width = word(3);
  const height = word(4);
  const layer = word(5);
  if (
    !word(0) ||
    (layer !== 0 && layer !== 1 && layer !== 2) ||
    !width ||
    width > 4096 ||
    !height ||
    height > 4096 ||
    width * height * 4 > 16 * 1024 * 1024 ||
    !word(11) ||
    word(11) > 65536 ||
    !word(12) ||
    word(12) > 65536 ||
    !word(15) ||
    !word(16) ||
    word(13) + word(15) > width ||
    word(14) + word(16) > height
  ) {
    throw new SnapshotDecodeError("invalid image placement");
  }
  return {
    id: word(0),
    generation: view.getBigUint64(start + 4, true).toString(),
    width,
    height,
    layer,
    z: view.getInt32(start + 24, true),
    col: view.getInt32(start + 28, true),
    row: view.getInt32(start + 32, true),
    offsetX: word(9),
    offsetY: word(10),
    pixelWidth: word(11),
    pixelHeight: word(12),
    sourceX: word(13),
    sourceY: word(14),
    sourceWidth: word(15),
    sourceHeight: word(16),
    placementId: word(17),
  };
}

/**
 * A zero-copy view over a decoded frame. Cell access reads the backing
 * ArrayBuffer directly. Only sparse graphemes and image placements allocate.
 */
export class Snapshot {
  readonly sequence: number;
  readonly cols: number;
  readonly rows: number;
  readonly cursorX: number;
  readonly cursorY: number;
  readonly cursorVisible: boolean;
  readonly cursorStyle: CursorStyle;
  readonly altScreen: boolean;
  readonly mouseTracking: boolean;
  readonly fullDamage: boolean;
  readonly defaultBg: number;
  readonly defaultFg: number;
  readonly scrollY: number;
  /** Total rows in the scrollable area; 0 on frames from older producers. */
  readonly scrollTotal: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly images: readonly ImagePlacement[];

  readonly #view: DataView;
  readonly #cellsOffset: number;
  readonly #rowsOffset: number;
  readonly #graphemeExtras: ReadonlyMap<number, string>;

  constructor(
    view: DataView,
    cellsOffset: number,
    rowsOffset: number,
    graphemeExtras: ReadonlyMap<number, string>,
    images: readonly ImagePlacement[] = [],
  ) {
    this.#view = view;
    this.#cellsOffset = cellsOffset;
    this.#rowsOffset = rowsOffset;
    this.#graphemeExtras = graphemeExtras;
    this.sequence =
      view.getUint32(12, true) + view.getUint32(16, true) * 2 ** 32;
    this.cols = view.getUint32(20, true);
    this.rows = view.getUint32(24, true);
    this.cursorX = view.getUint32(28, true);
    this.cursorY = view.getUint32(32, true);
    const frameFlags = view.getUint32(36, true);
    this.cursorVisible = (frameFlags & FRAME_CURSOR_VISIBLE) !== 0;
    this.altScreen = (frameFlags & FRAME_ALT_SCREEN) !== 0;
    this.mouseTracking = (frameFlags & FRAME_MOUSE_TRACKING) !== 0;
    this.fullDamage = (frameFlags & FRAME_FULL_DAMAGE) !== 0;
    this.cursorStyle = view.getUint32(40, true) as CursorStyle;
    this.defaultBg = view.getUint32(44, true);
    this.defaultFg = view.getUint32(48, true);
    this.scrollY = view.getUint32(52, true);
    this.scrollTotal = view.getUint32(80, true);
    this.cellWidth = view.getUint32(88, true);
    this.cellHeight = view.getUint32(92, true);
    this.images = images;
  }

  /**
   * True when the viewport shows the live end of the scrollback. The total is
   * absent on older frames, where the viewport could only be a rigid screen.
   */
  get atBottom(): boolean {
    return (
      this.scrollTotal === 0 || this.scrollY + this.rows >= this.scrollTotal
    );
  }

  cellCodepoint(index: number): number {
    return this.#view.getUint32(this.#cellOffset(index), true);
  }

  cellFg(index: number): number {
    return this.#view.getUint32(this.#cellOffset(index) + 4, true);
  }

  cellBg(index: number): number {
    return this.#view.getUint32(this.#cellOffset(index) + 8, true);
  }

  cellFlags(index: number): number {
    return this.#view.getUint16(this.#cellOffset(index) + 12, true);
  }

  rowFlags(row: number): number {
    if (row < 0 || row >= this.rows) {
      throw new RangeError(`row ${row} outside ${this.rows}-row snapshot`);
    }
    return this.#view.getUint32(this.#rowsOffset + row * ROW_LEN, true);
  }

  graphemeAt(index: number): string {
    const codepoint = this.cellCodepoint(index);
    if (codepoint === 0) {
      return "";
    }
    return (
      String.fromCodePoint(codepoint) + (this.#graphemeExtras.get(index) ?? "")
    );
  }

  #cellOffset(index: number): number {
    const count = this.cols * this.rows;
    if (index < 0 || index >= count) {
      throw new RangeError(`cell ${index} outside ${count}-cell snapshot`);
    }
    return this.#cellsOffset + index * CELL_LEN;
  }
}

export function decodeSnapshot(buffer: ArrayBuffer): Snapshot {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  if (bytes.length < HEADER_LEN) {
    throw new SnapshotDecodeError(
      `truncated snapshot: ${bytes.length} < ${HEADER_LEN}`,
    );
  }
  const word = (offset: number): number => view.getUint32(offset, true);
  if (word(0) !== MAGIC) {
    throw new SnapshotDecodeError("bad snapshot magic");
  }
  if (word(4) !== VERSION && word(4) !== TEXT_VERSION) {
    throw new SnapshotDecodeError(`unsupported snapshot version ${word(4)}`);
  }
  if (word(8) !== HEADER_LEN) {
    throw new SnapshotDecodeError(`unexpected header length ${word(8)}`);
  }
  const cols = word(20);
  const rows = word(24);
  if (cols === 0 || rows === 0 || cols > 1024 || rows > 1024) {
    throw new SnapshotDecodeError(`bad snapshot dimensions ${cols}x${rows}`);
  }
  if (word(40) > 3) {
    throw new SnapshotDecodeError(`invalid cursor style ${word(40)}`);
  }
  const cellsOffset = word(56);
  const rowsOffset = word(60);
  const extrasOffset = word(64);
  const extrasLength = word(68);
  if (word(72) !== CELL_LEN || word(76) !== ROW_LEN) {
    throw new SnapshotDecodeError("unexpected record length");
  }
  const expectedRowsOffset = HEADER_LEN + cols * rows * CELL_LEN;
  const expectedExtrasOffset = expectedRowsOffset + rows * ROW_LEN;
  const imageCount = word(84);
  if (
    (word(4) === TEXT_VERSION && (imageCount || word(88) || word(92))) ||
    imageCount > 512 ||
    (imageCount && (!word(88) || !word(92)))
  ) {
    throw new SnapshotDecodeError("invalid image header");
  }
  const imagesOffset = expectedExtrasOffset + extrasLength;
  const expectedLength = imagesOffset + imageCount * IMAGE_LEN;
  if (
    cellsOffset !== HEADER_LEN ||
    rowsOffset !== expectedRowsOffset ||
    extrasOffset !== expectedExtrasOffset
  ) {
    throw new SnapshotDecodeError("non-contiguous snapshot sections");
  }
  if (bytes.length !== expectedLength) {
    throw new SnapshotDecodeError(
      `snapshot length ${bytes.length} != expected ${expectedLength}`,
    );
  }
  if (extrasLength < 4) {
    throw new SnapshotDecodeError("missing grapheme record count");
  }

  const graphemeExtras = new Map<number, string>();
  const recordCount = word(extrasOffset);
  if (recordCount > cols * rows) {
    throw new SnapshotDecodeError("too many grapheme records");
  }
  let offset = extrasOffset + 4;
  for (let record = 0; record < recordCount; record += 1) {
    if (offset + 8 > imagesOffset) {
      throw new SnapshotDecodeError("truncated grapheme record");
    }
    const cellIndex = word(offset);
    const count = word(offset + 4);
    offset += 8;
    if (cellIndex >= cols * rows || offset + count * 4 > imagesOffset) {
      throw new SnapshotDecodeError("invalid grapheme record");
    }
    let extra = "";
    for (let index = 0; index < count; index += 1) {
      const codepoint = word(offset);
      offset += 4;
      try {
        extra += String.fromCodePoint(codepoint);
      } catch {
        throw new SnapshotDecodeError(
          `invalid grapheme codepoint ${codepoint.toString(16)}`,
        );
      }
    }
    graphemeExtras.set(cellIndex, extra);
  }
  if (offset !== imagesOffset) {
    throw new SnapshotDecodeError("trailing grapheme data");
  }
  const images: ImagePlacement[] = [];
  for (; offset < bytes.length; offset += IMAGE_LEN) {
    images.push(readPlacement(view, offset));
  }
  return new Snapshot(view, cellsOffset, rowsOffset, graphemeExtras, images);
}

/** Client-side twin of Rust's demo frame for plain-browser development. */
export function demoSnapshot(): Snapshot {
  const cols = 48;
  const rows = 20;
  const extrasLength = 16;
  const rowsOffset = HEADER_LEN + cols * rows * CELL_LEN;
  const extrasOffset = rowsOffset + rows * ROW_LEN;
  const buffer = new ArrayBuffer(extrasOffset + extrasLength);
  const view = new DataView(buffer);
  const setWord = (offset: number, value: number): void =>
    view.setUint32(offset, value, true);

  const header = [
    MAGIC,
    TEXT_VERSION,
    HEADER_LEN,
    0,
    0,
    cols,
    rows,
    2,
    11,
    FRAME_CURSOR_VISIBLE | FRAME_FULL_DAMAGE,
    0,
    0x000a0a0a,
    0x00e7e0d2,
    0,
    HEADER_LEN,
    rowsOffset,
    extrasOffset,
    extrasLength,
    CELL_LEN,
    ROW_LEN,
    rows,
    0,
    0,
    0,
  ];
  header.forEach((value, index) => setWord(index * 4, value));
  for (let index = 0; index < cols * rows; index += 1) {
    const offset = HEADER_LEN + index * CELL_LEN;
    setWord(offset + 4, DEFAULT_COLOR);
    setWord(offset + 8, DEFAULT_COLOR);
  }

  const put = (row: number, col: number, text: string, fg: number): void => {
    let currentCol = col;
    for (const character of text) {
      if (currentCol >= cols) break;
      const offset = HEADER_LEN + (row * cols + currentCol) * CELL_LEN;
      setWord(offset, character.codePointAt(0) ?? 0);
      setWord(offset + 4, fg);
      setWord(offset + 8, DEFAULT_COLOR);
      currentCol += 1;
    }
  };
  put(1, 2, "shitty - Ghostty terminal", 0x0022d3ee);
  put(3, 2, "VT core   : libghostty-vt", 0x004ade80);
  put(4, 2, "SSH       : russh", 0x004ade80);
  put(5, 2, "renderer  : binary canvas grid", 0x004ade80);
  put(7, 2, "MVP: correct shells and TUIs first", 0x008b8494);
  put(9, 2, "e", 0x0022d3ee);
  put(9, 4, "Unicode ready", 0x0022d3ee);
  put(10, 2, "界", 0x0022d3ee);
  view.setUint16(HEADER_LEN + (10 * cols + 2) * CELL_LEN + 12, FLAG_WIDE, true);
  view.setUint16(
    HEADER_LEN + (10 * cols + 3) * CELL_LEN + 12,
    FLAG_SPACER_TAIL,
    true,
  );
  for (let row = 0; row < rows; row += 1) {
    setWord(rowsOffset + row * ROW_LEN, ROW_DIRTY);
  }
  setWord(extrasOffset, 1);
  setWord(extrasOffset + 4, 9 * cols + 2);
  setWord(extrasOffset + 8, 1);
  setWord(extrasOffset + 12, 0x301);
  return decodeSnapshot(buffer);
}
