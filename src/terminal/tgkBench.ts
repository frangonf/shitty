// Standalone Chromium probe. The app does not import this module.
import { paintGrid } from "./gridRenderer";
import { decodeSnapshot } from "./snapshot";
import { TerminalImageCache } from "./terminalImages";

function unpack(text: string) {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer;
}
function timings(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) =>
    Number(sorted[Math.ceil(sorted.length * p) - 1]!.toFixed(3));
  return { p50: at(0.5), p95: at(0.95) };
}

export async function measure(fixtures: { grid: string; rgba: string }[]) {
  const frames = fixtures.map(({ grid, rgba }) => ({
    grid: unpack(grid),
    rgba: unpack(rgba),
  }));
  const first = decodeSnapshot(frames[0]!.grid);
  const width = first.cols * first.cellWidth;
  const height = first.rows * first.cellHeight;
  const scale = devicePixelRatio;
  const metrics = {
    cellWidth: first.cellWidth / scale,
    cellHeight: first.cellHeight / scale,
    baseline: 13 / scale,
    fontSize: 14 / scale,
    fontFamily: "monospace",
  };
  const cache = new TerminalImageCache();
  let fetches = 0;
  let changed = 0;
  const load: number[] = [],
    paint: number[] = [],
    interval: number[] = [];
  const samples = 96;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.style.width = width / scale + "px";
  canvas.style.height = height / scale + "px";
  document.body.append(canvas);
  const context = canvas.getContext("2d")!;
  context.setTransform(scale, 0, 0, scale, 0, 0);
  const draw = async (i: number, target: CanvasRenderingContext2D) => {
    const data = frames[i % frames.length]!;
    const start = performance.now();
    const frame = decodeSnapshot(data.grid);
    const images = await cache.load(frame.images, () => {
      fetches++;
      return Promise.resolve(data.rgba);
    });
    const ready = performance.now();
    paintGrid(target, frame, metrics, true, 0, "dark", -1, images);
    const end = performance.now();
    load.push(ready - start);
    paint.push(end - ready);
  };
  try {
    // Do readback on a separate surface so Chromium can choose its normal
    // drawing path for the timed pass.
    const check = document.createElement("canvas");
    check.width = width;
    check.height = height;
    const probe = check.getContext("2d", { willReadFrequently: true })!;
    probe.setTransform(context.getTransform());
    let previous: Uint8ClampedArray | undefined;
    for (let i = 0; i < frames.length; i++) {
      await draw(i, probe);
      const pixels = probe.getImageData(0, 0, width, height).data;
      if (previous && pixels.some((v, j) => v !== previous![j])) changed++;
      previous = pixels;
    }
    check.width = 0;
    previous = undefined;
    for (let i = 0; i < frames.length; i++) await draw(i, context);
    load.length = paint.length = fetches = 0;
    let last = 0;
    for (let i = 0; i < samples; i++) {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
      const now = performance.now();
      if (last) interval.push(now - last);
      last = now;
      await draw(i, context);
    }
    return {
      width,
      height,
      changed,
      samples,
      fetches,
      peakAssetBytes: Math.max(...frames.map((f) => f.rgba.byteLength)),
      ms: {
        decodeAndUpload: timings(load),
        paint: timings(paint),
        interval: timings(interval),
      },
    };
  } finally {
    cache.close();
  }
}
