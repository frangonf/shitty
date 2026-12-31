import { resolve } from "node:path";
import { copyFile } from "node:fs/promises";
import { build } from "vite";
import { checkPottyDemo } from "./potty-sdk.ts";

await build({
  configFile: false,
  publicDir: false,
  root: resolve("src/shittyui/project"),
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: checkPottyDemo("project"),
  },
  build: { outDir: resolve("target/project"), emptyOutDir: true },
});
await copyFile(
  "src/shittyui/potty/sdk/LICENSE",
  "target/project/potty-LICENSE",
);
