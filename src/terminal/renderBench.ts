// This entry point is bundled only by the benchmark runner.
import { decodeSnapshot } from "./snapshot";
import { measureGridMetrics, paintGrid } from "./gridRenderer";
import {
  TERMINAL_FONT_FAMILY,
  TERMINAL_FONT_NAME,
  TERMINAL_FONT_SIZE,
} from "./terminalFont";

function fromBase64(encoded: string) {
  return Uint8Array.from(atob(encoded), (byte) => byte.charCodeAt(0)).buffer;
}

let replay: (iterations: number) => Promise<number[][]>;

export async function prepare(encoded: string[]) {
  const font = await new FontFace(
    TERMINAL_FONT_NAME,
    "url(/regular.woff2)",
  ).load();
  document.fonts.add(font);
  const frames = encoded.map(fromBase64);
  const first = decodeSnapshot(frames[0]!);
  const canvas = document.createElement("canvas");
  document.body.append(canvas);
  const context = canvas.getContext("2d")!;
  const metrics = measureGridMetrics(
    context,
    TERMINAL_FONT_SIZE,
    TERMINAL_FONT_FAMILY,
  );
  const w = metrics.cellWidth * first.cols;
  const h = metrics.cellHeight * first.rows;
  canvas.width = Math.round(w * devicePixelRatio);
  canvas.height = Math.round(h * devicePixelRatio);
  canvas.style.width = w + "px";
  canvas.style.height = h + "px";
  context.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);

  // Check real pixels outside the timed interval. A missing dirty bit or a
  // blank/no-op painter must not produce an attractive timing result.
  const check = document.createElement("canvas");
  check.width = canvas.width;
  check.height = canvas.height;
  const probe = check.getContext("2d", { willReadFrequently: true })!;
  probe.setTransform(context.getTransform());
  const pixels = () =>
    probe.getImageData(0, 0, canvas.width, canvas.height).data;
  paintGrid(probe, first, metrics, true);
  const before = pixels();
  const next = decodeSnapshot(frames[1]!);
  paintGrid(probe, next, metrics);
  const after = pixels();
  if (!after.some((value, i) => value !== before[i]))
    throw new Error("No changed pixels");
  paintGrid(probe, next, metrics, true);
  const repainted = pixels();
  const different = repainted.findIndex((value, i) => value !== after[i]);
  if (different !== -1)
    throw new Error(
      `Pixel mismatch at byte ${different}: ${after[different]} vs ${repainted[different]} in ${canvas.width}x${canvas.height}`,
    );
  check.width = 0;
  paintGrid(context, first, metrics, true);

  replay = async (count) => {
    const timings: number[][] = [];
    let last = 0;
    for (let i = 0; i < count; i++) {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
      const begin = performance.now();
      const snapshot = decodeSnapshot(frames[i % frames.length]!);
      const decoded = performance.now();
      paintGrid(context, snapshot, metrics);
      const end = performance.now();
      timings.push([decoded - begin, end - decoded, begin - last]);
      last = begin;
    }
    return timings;
  };
  await replay(frames.length * 2);
  return {
    canvasBytes: canvas.width * canvas.height * 4,
    cols: first.cols,
    rows: first.rows,
  };
}

export function measure(iterations: number) {
  return replay(iterations);
}
