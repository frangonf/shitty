import { dag, Directory, func, object } from "@dagger.io/dagger";

type CheckStep = {
  name: string;
  command: string[];
};

const FRONTEND_CHECKS: readonly CheckStep[] = [
  { name: "audit", command: ["pnpm", "audit", "-r"] },
  { name: "format", command: ["pnpm", "format:check"] },
  { name: "lint", command: ["pnpm", "lint"] },
  { name: "typecheck", command: ["pnpm", "typecheck"] },
  { name: "test", command: ["pnpm", "test:web"] },
  { name: "tooling-test", command: ["pnpm", "test:tooling"] },
  { name: "build", command: ["pnpm", "build:web"] },
];

const RUST_CHECKS: readonly CheckStep[] = [
  {
    name: "format",
    command: [
      "cargo",
      "fmt",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--all",
      "--",
      "--check",
    ],
  },
  {
    name: "clippy",
    command: [
      "cargo",
      "clippy",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--all-targets",
      "--locked",
      "--",
      "-D",
      "warnings",
    ],
  },
  {
    name: "test",
    command: [
      "cargo",
      "test",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--locked",
    ],
  },
  {
    name: "build",
    command: [
      "cargo",
      "build",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--bin",
      "shitty",
      "--locked",
    ],
  },
];

const SOURCE_EXCLUDES = [
  ".git",
  ".mise",
  "ci/node_modules",
  "ci/sdk",
  "dist",
  "node_modules",
  "src-tauri/target",
  "target",
];

@object()
export class Ci {
  private frontendBase(source: Directory) {
    const pnpmStore = dag.cacheVolume("shitty-pnpm-store");
    const miseData = dag.cacheVolume("shitty-mise-data");
    const miseInstaller = dag.http(
      "https://github.com/jdx/mise/releases/download/v2026.10.25/install.sh",
    );

    return dag
      .container()
      .from(
        "node:26.13.0-bookworm-slim@sha256:bc0a2afd3b74ce12222fc8bab99271e66257f021078f5f4a5d687a77d280c1d9",
      )
      .withEnvVariable("DEBIAN_FRONTEND", "noninteractive")
      .withExec(["apt-get", "update", "-qq"])
      .withExec([
        "apt-get",
        "install",
        "-y",
        "-qq",
        "--no-install-recommends",
        "ca-certificates",
        "curl",
        "zsh",
      ])
      .withEnvVariable("MISE_VERSION", "2026.10.25")
      .withEnvVariable("MISE_INSTALL_FROM_GITHUB", "1")
      .withEnvVariable("MISE_INSTALL_HELP", "0")
      .withEnvVariable("MISE_INSTALL_MUSL", "1")
      .withEnvVariable("MISE_INSTALL_PATH", "/usr/local/bin/mise")
      .withEnvVariable("MISE_DATA_DIR", "/mise")
      .withEnvVariable("MISE_CACHE_DIR", "/mise/cache")
      .withEnvVariable(
        "PATH",
        "/mise/shims:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
      )
      .withWorkdir("/app")
      .withMountedCache("/mise", miseData)
      .withMountedCache("/pnpm-store", pnpmStore)
      .withFile("/tmp/install-mise.sh", miseInstaller)
      .withExec(["/bin/sh", "/tmp/install-mise.sh"])
      .withFile("/app/mise.toml", source.file("mise.toml"))
      .withFile("/app/mise.lock", source.file("mise.lock"))
      .withFile("/app/package.json", source.file("package.json"))
      .withFile("/app/pnpm-lock.yaml", source.file("pnpm-lock.yaml"))
      .withFile("/app/pnpm-workspace.yaml", source.file("pnpm-workspace.yaml"))
      .withExec(["mise", "trust", "/app/mise.toml"])
      .withExec(["mise", "install", "--locked", "pnpm"])
      .withExec(["pnpm", "config", "set", "store-dir", "/pnpm-store"])
      .withExec(["pnpm", "install", "--frozen-lockfile", "--prefer-offline"])
      .withDirectory("/app", source, { exclude: SOURCE_EXCLUDES });
  }

  private rustBase(source: Directory) {
    const cargoGit = dag.cacheVolume("shitty-cargo-git");
    const cargoRegistry = dag.cacheVolume("shitty-cargo-registry");
    const cargoTarget = dag.cacheVolume("shitty-cargo-target");
    const miseData = dag.cacheVolume("shitty-rust-mise-data");
    const miseInstaller = dag.http(
      "https://github.com/jdx/mise/releases/download/v2026.10.25/install.sh",
    );

    return dag
      .container()
      .from(
        "rust:1.99.1-bookworm@sha256:9181b56c2a21ab1d5e73cffe04fc762426d30aa7fac3c91141dd033f49a7fc8b",
      )
      .withEnvVariable("DEBIAN_FRONTEND", "noninteractive")
      .withEnvVariable("CARGO_INCREMENTAL", "0")
      .withEnvVariable("MISE_VERSION", "2026.10.25")
      .withEnvVariable("MISE_INSTALL_FROM_GITHUB", "1")
      .withEnvVariable("MISE_INSTALL_HELP", "0")
      .withEnvVariable("MISE_INSTALL_MUSL", "1")
      .withEnvVariable("MISE_INSTALL_PATH", "/usr/local/bin/mise")
      .withEnvVariable("MISE_DATA_DIR", "/mise")
      .withEnvVariable("MISE_CACHE_DIR", "/mise/cache")
      .withEnvVariable(
        "PATH",
        "/mise/shims:/usr/local/cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
      )
      .withExec(["apt-get", "update", "-qq"])
      .withExec([
        "apt-get",
        "install",
        "-y",
        "-qq",
        "--no-install-recommends",
        "ca-certificates",
        "curl",
        "libayatana-appindicator3-dev",
        "libgtk-3-dev",
        "librsvg2-dev",
        "libssl-dev",
        "libwebkit2gtk-4.1-dev",
        "patchelf",
        "pkg-config",
      ])
      .withExec(["rustup", "component", "add", "clippy", "rustfmt"])
      .withWorkdir("/app")
      .withMountedCache("/usr/local/cargo/git", cargoGit)
      .withMountedCache("/usr/local/cargo/registry", cargoRegistry)
      .withMountedCache("/app/src-tauri/target", cargoTarget)
      .withMountedCache("/mise", miseData)
      .withFile("/tmp/install-mise.sh", miseInstaller)
      .withExec(["/bin/sh", "/tmp/install-mise.sh"])
      .withFile("/app/mise.toml", source.file("mise.toml"))
      .withFile("/app/mise.lock", source.file("mise.lock"))
      .withExec(["mise", "trust", "/app/mise.toml"])
      .withExec(["mise", "install", "--locked", "zig"])
      .withDirectory("/app", source, { exclude: SOURCE_EXCLUDES });
  }

  private async execute(
    container: ReturnType<Ci["frontendBase"]>,
    steps: readonly CheckStep[],
  ) {
    let current = container;
    const completed: string[] = [];

    for (const step of steps) {
      current = current.withExec(step.command);
      await current.sync();
      completed.push(step.name);
    }

    return completed.join(", ");
  }

  @func()
  async frontend(source: Directory): Promise<string> {
    return this.execute(this.frontendBase(source), FRONTEND_CHECKS);
  }

  @func()
  async rust(source: Directory): Promise<string> {
    return this.execute(this.rustBase(source), RUST_CHECKS);
  }

  @func()
  async check(source: Directory): Promise<string> {
    const [frontend, rust] = await Promise.all([
      this.frontend(source),
      this.rust(source),
    ]);
    return `frontend: ${frontend}\nrust: ${rust}`;
  }
}
