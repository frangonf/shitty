import { build } from "vite";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";

// Local experiment. Keep the sibling private SDK read-only and optional for normal builds.
const potty = resolve(process.env.POTTY_ROOT ?? "../potty");
const sdk = join(potty, "packages");
// `pnpm build:sdk` in Potty emits its private modules here.
const runtime = join(potty, "dist/runtime/packages");
const assets = join(sdk, "session/dist/guest");
const ghost = join(sdk, "sidecar/node_modules/@gkoreli/ghostty-vt-js/dist");
const kernel = join(potty, "node_modules/unkernel/dist");
const outDir = resolve("target/potty");
const hash = createHash("sha256")
  .update(await readFile(join(assets, "ghostty.wasm")))
  .digest("hex");
if (
  ![
    "db63f0ed3525b5b562bdc80158bdca2bbdc1e978f8db5baf28d0db56b3fbdc2a",
    "88a0576be140e0e2202b8308973f72dc4a218a0802f3223593fadcb816a2101b",
  ].includes(hash)
)
  throw new Error("Unrecognized Potty Ghostty build");

await build({
  configFile: false,
  root: resolve("src/shittyui/potty"),
  publicDir: false,
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@potty/react": join(sdk, "react/dist/index.mjs"),
      "@potty/session": join(sdk, "session/dist/index.mjs"),
      "@potty/input": join(runtime, "client-core/terminal.cjs"),
      "@potty/pty": join(runtime, "session/pty.mjs"),
      "@potty/engine": join(runtime, "sidecar/engine.mjs"),
      "unkernel/web": "/unkernel/web.mjs",
      "@vt/browser": join(ghost, "browser-terminal/index.js"),
      "@vt/effects": join(ghost, "browser-terminal/vt/effects.js"),
      "@vt/paste": join(ghost, "wasm/paste.js"),
      "../embed": resolve("target/shittyui/index.mjs"),
    },
  },
  build: {
    outDir,
    emptyOutDir: true,
    rolldownOptions: { external: ["/unkernel/web.mjs"] },
  },
});
await mkdir(join(outDir, "unkernel/_chunks"), { recursive: true });
for (const file of [
  "web.mjs",
  "_chunks/core.mjs",
  "_chunks/rolldown-runtime.mjs",
  "_chunks/client.mjs",
]) {
  await copyFile(join(kernel, file), join(outDir, "unkernel", file));
}
for (const file of [
  "ghostty.wasm",
  "unkernel.wasm",
  "ghostty-LICENSE",
  "ghostty-THIRD_PARTY_NOTICES.md",
  "unkernel-LICENSE",
  "unkernel-LICENSE-MIT",
  "unkernel-THIRD-PARTY.md",
]) {
  await copyFile(join(assets, file), join(outDir, file));
}
await copyFile("LICENSE", join(outDir, "LICENSE"));
await copyFile("node_modules/react/LICENSE", join(outDir, "react-LICENSE"));
await copyFile(
  "node_modules/react-dom/LICENSE",
  join(outDir, "react-dom-LICENSE"),
);
