import { afterEach, describe, expect, it, vi } from "vitest";

import { paintGrid } from "./gridRenderer";
import {
  DEFAULT_COLOR,
  FLAG_HIDDEN,
  HEADER_LEN,
  Snapshot,
  type ImagePlacement,
} from "./snapshot";
import { imageKey, TerminalImageCache } from "./terminalImages";

const image: ImagePlacement = {
  id: 7,
  generation: "9007199254740993",
  width: 2,
  height: 1,
  layer: 1,
  z: -1,
  col: 0,
  row: -1,
  offsetX: 2,
  offsetY: 3,
  pixelWidth: 8,
  pixelHeight: 24,
  sourceX: 1,
  sourceY: 0,
  sourceWidth: 1,
  sourceHeight: 1,
  placementId: 4,
};

function frame(images: ImagePlacement[], flags = 0) {
  const view = new DataView(new ArrayBuffer(HEADER_LEN + 20));
  for (const [offset, value] of [
    [20, 1],
    [24, 1],
    [36, flags ? 1 : 0],
    [44, 0x121212],
    [48, 0xffffff],
    [88, 8],
    [92, 16],
    [HEADER_LEN, 65],
    [HEADER_LEN + 4, DEFAULT_COLOR],
    [HEADER_LEN + 8, 0x226688],
    [HEADER_LEN + 12, flags],
  ] as const) {
    view.setUint32(offset, value, true);
  }
  return new Snapshot(view, HEADER_LEN, HEADER_LEN + 16, new Map(), images);
}

function stubSurfaces() {
  const putImageData = vi.fn<(pixels: ImageData) => void>();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    createImageData: (w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4),
    }),
    putImageData,
  } as unknown as CanvasRenderingContext2D);
  return putImageData;
}

afterEach(() => vi.restoreAllMocks());

describe("visible image assets", () => {
  it("fetches each visible generation once, reuses it across scroll and revokes removed placements", async () => {
    const put = stubSurfaces();
    const cache = new TerminalImageCache();
    const read = vi.fn(() =>
      Promise.resolve(new Uint8Array([0, 0, 0, 0, 255, 0, 0, 255]).buffer),
    );
    const first = await cache.load([image, { ...image, placementId: 9 }], read);
    const canvas = first.get(imageKey(image))!;
    expect([canvas.width, canvas.height]).toEqual([2, 1]);
    expect([...put.mock.calls[0]![0].data]).toEqual([
      0, 0, 0, 0, 255, 0, 0, 255,
    ]);
    expect(
      (await cache.load([{ ...image, row: 3 }], read)).get(imageKey(image)),
    ).toBe(canvas);
    expect(read).toHaveBeenCalledExactlyOnceWith(image.id, image.generation);
    const next = { ...image, generation: "9007199254740994" };
    const replaced = await cache.load([next], read);
    expect(read).toHaveBeenCalledTimes(2);
    expect(replaced.has(imageKey(image))).toBe(false);
    expect(canvas.width).toBe(0);
    const newCanvas = replaced.get(imageKey(next))!;
    expect((await cache.load([], read)).size).toBe(0);
    expect(newCanvas.width).toBe(0);
    await cache.load([next], read);
    expect(read).toHaveBeenCalledTimes(3);
    cache.close();
  });

  it("discards stale and malformed replies without reusing previous pixels", async () => {
    const put = stubSurfaces();
    const cache = new TerminalImageCache();
    expect(
      (await cache.load([image], () => Promise.resolve(new ArrayBuffer(0))))
        .size,
    ).toBe(0);
    await expect(
      cache.load([image], () => Promise.resolve(new ArrayBuffer(4))),
    ).rejects.toThrow();
    const read = vi.fn(() => Promise.resolve(new ArrayBuffer(8)));
    const big = { ...image, width: 2048, height: 2048 };
    await expect(
      cache.load([big, { ...big, id: 8 }, { ...big, id: 9 }], read),
    ).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  it("ignores an outstanding fetch after the workspace closes and starts reattachment cold", async () => {
    const put = stubSurfaces();
    const cache = new TerminalImageCache();
    let reply!: (value: ArrayBuffer) => void;
    const first = cache.load(
      [image],
      () =>
        new Promise((resolve) => {
          reply = resolve;
        }),
    );
    cache.close();
    reply(new ArrayBuffer(8));
    expect((await first).size).toBe(0);
    expect(put).not.toHaveBeenCalled();
    const fresh = new TerminalImageCache();
    expect(
      (await fresh.load([image], () => Promise.resolve(new ArrayBuffer(8))))
        .size,
    ).toBe(1);
    expect(put).toHaveBeenCalledOnce();
    fresh.close();
  });
});

const metrics = {
  cellWidth: 4,
  cellHeight: 8,
  baseline: 6,
  fontSize: 8,
  fontFamily: "monospace",
};

it("composites all three layers around explicit backgrounds and text on a clean row", () => {
  const calls: string[] = [];
  const drawImage = vi.fn((canvas: HTMLCanvasElement) => calls.push(canvas.id));
  const context = {
    drawImage,
    fillRect: () => calls.push("background"),
    fillText: () => calls.push("text"),
  } as unknown as CanvasRenderingContext2D;
  const placements = ([0, 1, 2] as const).map((layer) => ({
    ...image,
    layer,
    id: layer + 1,
  }));
  const surfaces = new Map(
    placements.map((p) => {
      const canvas = document.createElement("canvas");
      canvas.id = String(p.layer);
      canvas.width = p.width;
      canvas.height = p.height;
      return [imageKey(p), canvas] as const;
    }),
  );
  paintGrid(
    context,
    frame(placements),
    metrics,
    false,
    0,
    "dark",
    -1,
    surfaces,
  );
  expect(calls).toEqual(["background", "0", "background", "1", "text", "2"]);
  expect(drawImage).toHaveBeenCalledWith(
    surfaces.get(imageKey(placements[0]!)),
    1,
    0,
    1,
    1,
    1,
    -6.5,
    4,
    12,
  );
  calls.length = 0;
  paintGrid(
    context,
    frame(placements, FLAG_HIDDEN),
    metrics,
    true,
    0,
    "eink",
    -1,
    surfaces,
  );
  expect(calls.every((call) => call === "background")).toBe(true);
});
