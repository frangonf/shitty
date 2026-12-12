import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

// Compile only the exported graph. Never include a host build or its test fixtures by glob.
const output = resolve("target/shittyui-pack");
const staging = mkdtempSync(join(tmpdir(), "shittyui-build-"));
mkdirSync(output, { recursive: true });
interface Manifest {
  version: string;
  exports: Record<string, string | { types: string; import: string }>;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}
function compile(name: string) {
  const source = resolve("src/shittyui", name);
  const dir = join(staging, name);
  mkdirSync(dir);
  const manifest = JSON.parse(
    readFileSync(join(source, "package.json"), "utf8"),
  ) as Manifest;
  const config = join(staging, name + ".json");
  writeFileSync(
    config,
    JSON.stringify({
      extends: join(source, "tsconfig.json"),
      compilerOptions: {
        noEmit: false,
        declaration: true,
        outDir: dir,
        tsBuildInfoFile: join(staging, name + ".tsbuildinfo"),
      },
    }),
  );
  execFileSync("tsc", ["--project", config], { stdio: "inherit" });
  copyFileSync("LICENSE", join(dir, "LICENSE"));
  copyFileSync(join(source, "README.md"), join(dir, "README.md"));
  manifest.exports = { ".": { types: "./index.d.ts", import: "./index.js" } };
  return { dir, manifest };
}
function pack({ dir, manifest }: ReturnType<typeof compile>) {
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  execFileSync("pnpm", ["pack", "--pack-destination", output], {
    cwd: dir,
    stdio: "inherit",
  });
}
try {
  const core = compile("core");
  for (const asset of [
    "protocol/event.schema.json",
    "protocol/offer.schema.json",
    "protocol/vectors.json",
    "protocol/recording.json",
    "fixtures/commands.json",
  ]) {
    mkdirSync(join(core.dir, asset.split("/")[0]), { recursive: true });
    copyFileSync(join("src/shittyui", asset), join(core.dir, asset));
    core.manifest.exports["./" + asset] = "./" + asset;
  }
  pack(core);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
