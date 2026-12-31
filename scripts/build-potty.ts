import { build } from "vite";
import { copyFile } from "node:fs/promises";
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
