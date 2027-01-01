// Browser-only entry for the offline image smoke. No runtime entry imports it.
import { decodeSnapshot } from "./snapshot";
import { paintGrid } from "./gridRenderer";
import { TerminalImageCache, supportsTerminalImages } from "./terminalImages";

interface Fixture {
  label: string;
  grid: string;
  assets: Record<string, string>;
}

function bytes(data: string): ArrayBuffer {
  return Uint8Array.from(atob(data), (character) => character.charCodeAt(0))
    .buffer;
}

export async function inspect(frames: Fixture[], scale: number) {
  if (!supportsTerminalImages())
    throw new Error("Missing Canvas2D graphics support.");
  const cache = new TerminalImageCache();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.setTransform(scale, 0, 0, scale, 0, 0);
  const metrics = {
    cellWidth: 8 / scale,
    cellHeight: 16 / scale,
    baseline: 13 / scale,
    fontSize: 14 / scale,
    fontFamily: "monospace",
  };
  const pixels: Record<string, number[]> = {};
  let fetches = 0;
  let hadImages = false;
  try {
    for (const { label, grid, assets } of frames) {
      const snapshot = decodeSnapshot(bytes(grid));
      const surfaces = await cache.load(snapshot.images, (id, generation) => {
        fetches++;
        const rgba = assets[id + ":" + generation];
        if (!rgba) throw new Error("Missing fixture image generation.");
        return Promise.resolve(bytes(rgba));
      });
      paintGrid(context, snapshot, metrics, hadImages, 0, "dark", -1, surfaces);
      hadImages = !!snapshot.images.length;
      pixels[label] = [...context.getImageData(4, 8, 1, 1).data];
      if (label === "virtual")
        pixels.lastRow = [...context.getImageData(4, 56, 1, 1).data];
    }
    return { fetches, pixels };
  } finally {
    cache.close();
  }
}
