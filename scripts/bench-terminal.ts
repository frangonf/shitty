import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { build } from "vite";
import { launchBrowser } from "./smoke-browser.ts";

declare global {
  interface Window {
    TerminalBench: {
      prepare(
        frames: string[],
      ): Promise<{ canvasBytes: number; cols: number; rows: number }>;
      measure(iterations: number): Promise<number[][]>;
    };
  }
}
interface Corpus {
  mode: string;
  cols: number;
  rows: number;
  dpr: number;
  nativeNs: number[][];
  nativeProfile: string;
  rssWarmBytes: number | null;
  rssEndBytes: number | null;
  damagedRows: number;
  frames: number[][];
}

function summary(rows: number[][], index: number, divisor = 1) {
  const sorted = rows.map((row) => row[index]! / divisor).sort((a, b) => a - b);
  assert(
    sorted.length > 0 &&
      sorted.every((value) => Number.isFinite(value) && value >= 0),
  );
  const percentile = (fraction: number) =>
    Number(sorted[Math.ceil(sorted.length * fraction) - 1]!.toFixed(4));
  return { p50: percentile(0.5), p95: percentile(0.95) };
}

const buildResult = await build({
  configFile: false,
  publicDir: false,
  logLevel: "error",
  build: {
    lib: {
      entry: "src/terminal/renderBench.ts",
      name: "TerminalBench",
      formats: ["iife"],
    },
    write: false,
  },
});
const bundle = Array.isArray(buildResult) ? buildResult[0] : buildResult;
assert(bundle && "output" in bundle);
const chunk = bundle.output.find((file) => file.type === "chunk");
assert(chunk?.type === "chunk");

const browser = await launchBrowser();
const results = [];
try {
  for await (const line of createInterface({ input: process.stdin })) {
    const { frames, nativeNs, ...meta } = JSON.parse(line) as Corpus;
    assert.equal(frames.length, 8);
    assert.equal(nativeNs.length, 160);
    assert(meta.damagedRows > 0 && meta.damagedRows <= meta.rows);
    const page = await browser.newPage({
      deviceScaleFactor: meta.dpr,
      viewport: { width: 1440, height: 1000 },
    });
    // Intercept the whole origin, including the bundled font. Isolation gives
    // sub-millisecond browser timing without connecting to a network.
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (url === "http://127.0.0.1/regular.woff2")
        return route.fulfill({
          path: "src/assets/fonts/caskaydia-mono-nerd-font-mono-regular.woff2",
          contentType: "font/woff2",
        });
      if (url !== "http://127.0.0.1/") return route.abort();
      return route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><body></body>",
        headers: {
          "Cross-Origin-Opener-Policy": "same-origin",
          "Cross-Origin-Embedder-Policy": "require-corp",
        },
      });
    });
    await page.goto("http://127.0.0.1/");
    await page.addScriptTag({ content: chunk.code });
    const info = await page.evaluate(
      (data) => window.TerminalBench.prepare(data),
      frames.map((frame) => Buffer.from(frame).toString("base64")),
    );
    assert.equal(info.cols, meta.cols);
    assert.equal(info.rows, meta.rows);
    const cdp = await page.context().newCDPSession(page);
    const heap = async () => {
      await cdp.send("HeapProfiler.collectGarbage");
      return (await cdp.send("Runtime.getHeapUsage")).usedSize;
    };
    const heapWarmBytes = await heap();
    const browserMs = await page.evaluate(
      (count) => window.TerminalBench.measure(count),
      nativeNs.length,
    );
    const heapEndBytes = await heap();
    assert.equal(browserMs.length, nativeNs.length);
    results.push({
      ...meta,
      ...info,
      heapWarmBytes,
      heapEndBytes,
      frameBytes: frames[0]!.length,
      samples: browserMs.length,
      ms: {
        feed: summary(nativeNs, 0, 1e6),
        snapshot: summary(nativeNs, 1, 1e6),
        encode: summary(nativeNs, 2, 1e6),
        decode: summary(browserMs, 0),
        paint: summary(browserMs, 1),
        interval: summary(browserMs.slice(1), 2),
      },
    });
    await page.close();
  }
  assert.equal(results.length, 6);
  console.log(
    JSON.stringify(
      {
        version: 1,
        chromium: browser.version(),
        platform: process.platform,
        arch: process.arch,
        results,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
