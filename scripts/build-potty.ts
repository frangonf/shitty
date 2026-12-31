import { build } from "vite";
import { copyFile, readdir, readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { checkPottyDemo, guestAssets } from "./potty-sdk.ts";

const outDir = resolve("target/potty");
await build({
  configFile: false,
  root: resolve("src/shittyui/potty"),
  publicDir: false,
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      ...checkPottyDemo("potty"),
      "../embed": resolve("target/shittyui/index.mjs"),
    },
  },
  build: { outDir, emptyOutDir: true },
});
const { copyGuestAssets } = (await import(
  pathToFileURL(guestAssets()).href
)) as typeof import("../src/shittyui/potty/sdk/session/assets.mjs");
await copyGuestAssets(join(outDir, "potty"));
await copyFile("LICENSE", join(outDir, "LICENSE"));
await copyFile("src/shittyui/potty/sdk/LICENSE", join(outDir, "potty-LICENSE"));
await copyFile("node_modules/react/LICENSE", join(outDir, "react-LICENSE"));
await copyFile(
  "node_modules/react-dom/LICENSE",
  join(outDir, "react-dom-LICENSE"),
);

// Pin a complete, self-consistent set of runtime files. Build output is
// private and freshly emptied above. An interrupted update must never pair
// one SDK's worker with another SDK's WASM.
const files = [];
for (const name of (await readdir(outDir, { recursive: true })).sort()) {
  const path = join(outDir, name);
  if (!(await stat(path)).isFile()) continue;
  const hash = createHash("sha256")
    .update(await readFile(path))
    .digest("base64");
  files.push({ url: "/" + name, integrity: "sha256-" + hash });
}
await build({
  configFile: false,
  publicDir: false,
  define: {
    __GUEST_FILES__: JSON.stringify(files),
    __GUEST_REV__: JSON.stringify(
      createHash("sha256").update(JSON.stringify(files)).digest("hex"),
    ),
  },
  build: {
    outDir,
    emptyOutDir: false,
    lib: {
      entry: "src/shittyui/potty/offline-worker.ts",
      formats: ["iife"],
      name: "GuestCache",
      fileName: () => "guest-cache.js",
    },
  },
});
