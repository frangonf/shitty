import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "vite";
import { launchBrowser } from "./smoke-browser.ts";

interface Probe {
  measure(
    data: unknown,
  ): Promise<{ fetches: number; samples: number; changed: number }>;
}

export async function replay(path: string) {
  const bundle = await build({
    configFile: false,
    publicDir: false,
    logLevel: "error",
    build: {
      write: false,
      lib: {
        entry: "src/terminal/tgkBench.ts",
        name: "TgkBench",
        formats: ["iife"],
      },
    },
  });
  const result = Array.isArray(bundle) ? bundle[0] : bundle;
  assert(result && "output" in result);
  const script = result.output.find((file) => file.type === "chunk");
  assert(script?.type === "chunk");
  const frames: unknown = JSON.parse(await readFile(path, "utf8"));
  assert(Array.isArray(frames));
  assert.equal(frames.length, 8);
  const browser = await launchBrowser();
  try {
    for (const scale of [1, 2]) {
      const page = await browser.newPage({
        offline: true,
        deviceScaleFactor: scale,
        viewport: { width: 920, height: 600 },
      });
      await page.addScriptTag({ content: script.code });
      const report: Awaited<ReturnType<Probe["measure"]>> = await page.evaluate(
        (data) =>
          (window as unknown as { TgkBench: Probe }).TgkBench.measure(data),
        frames,
      );
      assert.equal(report.fetches, report.samples);
      assert.equal(report.changed, 7);
      console.log(
        JSON.stringify({ scale, browser: browser.version(), ...report }),
      );
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
