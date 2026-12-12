import { resolve, join } from "node:path";
import { build } from "vite";
const packages = resolve(process.env.POTTY_ROOT ?? "../potty", "packages");
await build({
  configFile: false,
  publicDir: false,
  root: resolve("src/shittyui/project"),
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@potty/session": join(packages, "session/dist/index.mjs"),
      "@potty/react": join(packages, "react/dist/index.mjs"),
      "../embed": resolve("target/shittyui/index.mjs"),
    },
  },
  build: { outDir: resolve("target/project"), emptyOutDir: true },
});
