import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

type Entries = Record<string, { import: string; types: string }>;

// A checkout exports source files for its own development. Use the same
// built entry points as a consumer installing the two packed archives.
function sdkPackage(name: "session" | "react") {
  const dir = process.env.POTTY_MODULES
    ? resolve(process.env.POTTY_MODULES, "@potty", name)
    : resolve(process.env.POTTY_ROOT ?? "../potty", "packages", name);
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
    name: string;
    exports: Entries;
    publishConfig?: { exports: Entries };
  };
  const entries = pkg.publishConfig?.exports ?? pkg.exports;
  return (key = ".") => {
    const entry = entries[key];
    if (
      pkg.name !== "@potty/" + name ||
      !entry ||
      ![entry.import, entry.types].every(
        (path) => path?.startsWith("./") && !path.includes(".."),
      )
    )
      throw Error("Missing packaged Potty entry for " + name + " " + key);
    return { js: resolve(dir, entry.import), types: resolve(dir, entry.types) };
  };
}

const session = sdkPackage("session");
export const guestAssets = () => session("./assets").js;

export function checkPottyDemo(demo: "potty" | "project") {
  const entries: Record<string, { js: string; types: string }> = {
    ...(demo === "potty" ? { "@potty/session/guest": session("./guest") } : {}),
    "@potty/session": session(),
    "@potty/react": sdkPackage("react")(),
  };
  const alias: Record<string, string> = {};
  const paths: Record<string, string[]> = {
    "@/*": [resolve("src/*")],
    react: [resolve("node_modules/@types/react/index.d.ts")],
  };
  for (const [name, entry] of Object.entries(entries)) {
    alias[name] = entry.js;
    paths[name] = [entry.types];
  }

  // The normal application and CI can build without any Potty packages.
  mkdirSync("target", { recursive: true });
  const config = resolve("target", "tsconfig." + demo + ".json");
  writeFileSync(
    config,
    JSON.stringify({
      extends: "../tsconfig.app.json",
      compilerOptions: {
        composite: false,
        incremental: true,
        tsBuildInfoFile: config + ".tsbuildinfo",
        paths,
      },
      include: ["../src/vite-env.d.ts", "../src/shittyui/" + demo],
      exclude: ["../src/shittyui/potty/sdk"],
    }),
  );
  execFileSync(resolve("node_modules/.bin/tsc"), ["-p", config], {
    stdio: "inherit",
  });
  return alias;
}
