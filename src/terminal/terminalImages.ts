import type { ImagePlacement } from "./snapshot";
import type { TerminalSource } from "./terminalHost";

export type ImageSurfaces = ReadonlyMap<string, HTMLCanvasElement>;

export function imageKey({ id, generation }: ImagePlacement): string {
  return id + ":" + generation;
}

export function supportsTerminalImages(): boolean {
  if (typeof CanvasRenderingContext2D === "undefined") return false;
  const context = document.createElement("canvas").getContext("2d");
  return (
    !!context &&
    typeof context.createImageData === "function" &&
    typeof context.putImageData === "function" &&
    typeof context.drawImage === "function"
  );
}

const MAX_VISIBLE_BYTES =
  (/Android|iPhone|iPad/i.test(globalThis.navigator?.userAgent ?? "")
    ? 12
    : 32) *
  1024 *
  1024;

/** Owned by one frame puller on one attachment. It serializes reads before
 * requesting a newer native frame, so no old generation can paint a new grid. */
export class TerminalImageCache {
  readonly #surfaces = new Map<string, HTMLCanvasElement>();
  #closed = false;

  async load(
    placements: readonly ImagePlacement[],
    read: TerminalSource["readImage"],
  ): Promise<ImageSurfaces> {
    if (!placements.length && !this.#surfaces.size) return this.#surfaces;
    const needed = new Map<string, ImagePlacement>();
    let remaining = MAX_VISIBLE_BYTES;
    for (const placement of placements) {
      if (!read || this.#closed) break;
      const key = imageKey(placement);
      if (needed.has(key)) continue;
      remaining -= placement.width * placement.height * 4;
      if (remaining < 0) throw new Error("Terminal image budget exceeded.");
      needed.set(key, placement);
    }

    for (const [key, canvas] of this.#surfaces) {
      if (!needed.has(key)) {
        canvas.width = 0;
        this.#surfaces.delete(key);
      }
    }
    for (const [key, image] of needed) {
      if (!read || this.#surfaces.has(key)) continue;
      const rgba = await read(image.id, image.generation);
      if (this.#closed) break;
      if (!(rgba instanceof ArrayBuffer))
        throw new Error("Missing binary terminal image.");
      // Empty means the actor revoked this generation (e.g. opt-out).
      if (!rgba.byteLength) continue;
      if (rgba.byteLength !== image.width * image.height * 4) {
        throw new Error("Invalid terminal image size.");
      }
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Terminal image canvas unavailable.");
      const data = context.createImageData(image.width, image.height);
      data.data.set(new Uint8ClampedArray(rgba));
      context.putImageData(data, 0, 0);
      this.#surfaces.set(key, canvas);
    }
    return this.#surfaces;
  }

  close() {
    this.#closed = true;
    for (const canvas of this.#surfaces.values()) canvas.width = 0;
    this.#surfaces.clear();
  }
}
