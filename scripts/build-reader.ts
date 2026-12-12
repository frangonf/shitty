import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "vite";

export function install(cwd: string, names: string[], peers: string[] = []) {
  const archives = names.map((name) => {
    const dir = name === "potty" ? "project" : name;
    const { version } = JSON.parse(
      readFileSync(join("src/shittyui", dir, "package.json"), "utf8"),
    ) as { version: string };
    return resolve(
      "target/shittyui-pack/shittyui-" + name + "-" + version + ".tgz",
    );
  });
  const links = peers.map(
    (name) => name + "@link:" + resolve("node_modules", name),
  );
  execFileSync(
    "pnpm",
    ["add", "--offline", "--ignore-scripts", ...archives, ...links],
    { cwd, stdio: "inherit" },
  );
}

export function createConsumer(cwd: string) {
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({ name: "reader-smoke", private: true, type: "module" }),
  );
  install(cwd, ["core"]);
}

// Build before installing adapters. Only the two archives and the host's React
// peers are available in this temporary project. No workspace aliases or plugins.
export async function buildReader(cwd: string, outDir: string) {
  install(cwd, ["react"], ["react", "react-dom"]);
  for (const name of ["index.html", "style.css", "main.mjs"])
    copyFileSync(join("src/shittyui/consumer", name), join(cwd, name));
  await build({
    root: cwd,
    configFile: false,
    publicDir: false,
    base: "./",
    envDir: false,
    build: { outDir, emptyOutDir: true },
  });
}

if (import.meta.main) {
  const cwd = mkdtempSync(join(tmpdir(), "shittyui-example-"));
  try {
    createConsumer(cwd);
    await buildReader(cwd, resolve("target/reader"));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
