// Pipe the Rust terminal_images example into this script. No HTTP server,
// user profile, SSH host or captured session is required.
import assert from "node:assert/strict";
import { json } from "node:stream/consumers";
import { build } from "vite";
import { launchBrowser } from "./smoke-browser.ts";

const frames: unknown = await json(process.stdin);
assert(Array.isArray(frames) && frames.length === 13);
const bundle = await build({
  configFile: false,
  logLevel: "error",
  publicDir: false,
  build: {
    lib: {
      entry: "src/terminal/terminalImages.smoke.ts",
      name: "TerminalImageSmoke",
      formats: ["iife"],
    },
    write: false,
  },
});
const output = Array.isArray(bundle) ? bundle[0] : bundle;
assert(output && "output" in output);
const script = output.output.find((file) => file.type === "chunk");
assert(script && script.type === "chunk");

interface Observations {
  fetches: number;
  pixels: Record<string, number[]>;
}
interface Probe {
  inspect(frames: unknown, scale: number): Promise<Observations>;
}
const browser = await launchBrowser();
try {
  for (const scale of [1, 2]) {
    const page = await browser.newPage({
      offline: true,
      deviceScaleFactor: scale,
    });
    await page.addScriptTag({ content: script.code });
    const { fetches, pixels }: Observations = await page.evaluate(
      ({ frames, scale }) =>
        (
          window as unknown as { TerminalImageSmoke: Probe }
        ).TerminalImageSmoke.inspect(frames, scale),
      { frames, scale },
    );
    const red = [255, 0, 0, 255],
      blue = [0, 0, 255, 255],
      green = [0, 255, 0, 255];
    const magenta = [255, 0, 255, 255];
    assert.deepEqual(pixels, {
      blank: pixels.blank,
      red,
      unchanged: red,
      edit: blue,
      copy: green,
      alternate: magenta,
      restore: green,
      deleted: pixels.blank,
      behind: blue,
      middle: [255, 255, 0, 255],
      alpha: [255, 127, 0, 255],
      virtual: magenta,
      lastRow: magenta,
      disabled: pixels.blank,
    });
    assert.equal(fetches, 9);
    await page.close();
    console.log(
      "Passed 13 native frames at scale",
      scale,
      "with",
      fetches,
      "asset reads.",
    );
  }
} finally {
  await browser.close();
}
