import { resolve, join } from "node:path";
import { readFileSync } from "node:fs";
import { build } from "vite";
// Prefer an installed SDK. Local checkout mode is only for the optional integration tests.
function sdk(name: "session" | "react") {
  const dir = process.env.POTTY_MODULES
    ? resolve(process.env.POTTY_MODULES, "@potty", name)
    : resolve(process.env.POTTY_ROOT ?? "../potty", "packages", name);
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
    name: string;
    exports?: Record<string, { import?: string }>;
  };
  const entry = pkg.exports?.["."]?.import;
  if (
    pkg.name !== "@potty/" + name ||
    !entry?.startsWith("./") ||
    entry.includes("..")
  )
    throw Error("Missing packaged Potty public entry for " + name);
  return resolve(dir, entry);
}
await build({
  configFile: false,
  publicDir: false,
  root: resolve("src/shittyui/project"),
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@potty/session": sdk("session"),
      "@potty/react": sdk("react"),
    },
  },
  build: { outDir: resolve("target/project"), emptyOutDir: true },
});
