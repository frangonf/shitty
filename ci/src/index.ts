import { dag, Directory } from "@dagger.io/core";
import { func, object } from "@dagger.io/module";

type CheckStep = {
  name: string;
  command: string[];
};

const FRONTEND_CHECKS: readonly CheckStep[] = [
  { name: "audit", command: ["pnpm", "audit", "-r"] },
  { name: "tauri", command: ["pnpm", "check:tauri"] },
  { name: "format", command: ["pnpm", "format:check"] },
  { name: "lint", command: ["pnpm", "lint"] },
  { name: "typecheck", command: ["pnpm", "typecheck"] },
  { name: "test", command: ["pnpm", "test:web", "--pool=vmThreads"] },
  { name: "tooling-test", command: ["pnpm", "test:tooling"] },
  { name: "build", command: ["pnpm", "build:web"] },
];

const RUST_CHECKS: readonly CheckStep[] = [
  // Matches `mise run test:netbird`, which would auto-install unrelated tools.
  {
    name: "netbird",
    command: [
      "sh",
      "-ec",
      'cd netbird; test -z "$(gofmt -l .)"; CGO_ENABLED=1 go test -mod=readonly .',
    ],
  },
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
  // SSH and Mosh between two NetBird peers on loopback. Runs last because the lab
  // build recompiles the crate. Compile first: the test limits its own cargo run.
  // Under mise's go shim, that cargo run would try to install mr-boxington.
  {
    name: "netbird-connection",
    command: [
      "sh",
      "-ec",
      `export SHITTY_NETBIRD_LAB=1
       cargo test --manifest-path src-tauri/Cargo.toml --locked --lib --no-run
       go=$(mise which go)
       cd netbird
       CGO_ENABLED=1 "$go" test -mod=readonly -count=1 -timeout 8m -v ./lab`,
    ],
  },
];

const RUST_IMAGE =
  "rust:1.100.0-bookworm@sha256:1b9dc70890ec494e466c87f5ad41ad544bfb30ea6acc99a3e068c47a4ae3f23e";

// The same NDK as the android:sdk task in mise.toml; the first check compares them.
const NDK = "android-ndk-r30";
const NDK_SHA256 =
  "753611f410d002cfcd3f3dc2ef49aad532089d3180b436c060a90bf0fcb64df2";

const ANDROID_CHECKS: readonly CheckStep[] = [
  {
    name: "ndk",
    command: [
      "sh",
      "-ec",
      `revision=$(sed -n 's/^Pkg.Revision = //p' "$NDK_HOME/source.properties")
       grep -F "ndk;$revision" mise.toml`,
    ],
  },
  // build.rs also compiles the NetBird bridge for this target.
  {
    name: "build",
    command: [
      "cargo",
      "build",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--lib",
      "--locked",
      "--target",
      "aarch64-linux-android",
    ],
  },
];

const SOURCE_EXCLUDES = [
  ".git",
  ".mise",
  "ci/node_modules",
  "ci/clients",
  "ci/entrypoint",
  "dist",
  "node_modules",
  "src/shittyui/*/node_modules",
  "src-tauri/target",
  "target",
];

@object()
export class Ci {
  private frontendBase(source: Directory) {
    const pnpmStore = dag.cacheVolume("shitty-pnpm-store");
    const miseData = dag.cacheVolume("shitty-mise-data");
    const miseInstaller = dag.http(
      "https://github.com/jdx/mise/releases/download/v2026.11.12/install.sh",
    );

    return dag
      .container()
      .from(
        "node:26.13.1-bookworm-slim@sha256:0042e17d232a87a2cd485be1da7900fca4d10a4ad11b29e9285da1d2e54798c9",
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
      .withEnvVariable("MISE_VERSION", "2026.11.12")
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
      .withFile(
        "/app/src/shittyui/core/package.json",
        source.file("src/shittyui/core/package.json"),
      )
      .withFile(
        "/app/src/shittyui/react/package.json",
        source.file("src/shittyui/react/package.json"),
      )
      .withFile(
        "/app/src/shittyui/project/package.json",
        source.file("src/shittyui/project/package.json"),
      )
      .withFile(
        "/app/src/shittyui/xterm/package.json",
        source.file("src/shittyui/xterm/package.json"),
      )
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
    const goCache = dag.cacheVolume("shitty-go-cache");
    const miseData = dag.cacheVolume("shitty-rust-mise-data");
    // On a cold cache Zig can abort fetching translate-c's aro dependency
    // over Git. Seed Ghostty's original archive so Zig verifies its contents
    // against the same package hash in the pinned build.zig.zon.
    const aroHash = "aro-0.0.0-JSD1QtuBNwCASyBtNF3pqTl_W3oAJQGEVyFAtrBSE_Pa";
    const aro = dag.http(
      "https://deps.files.ghostty.org/aro-d0c8c4d9c55daa7ef6e40cf0f630a5b5e900989b.tar.gz",
    );
    const miseInstaller = dag.http(
      "https://github.com/jdx/mise/releases/download/v2026.11.12/install.sh",
    );

    return dag
      .container()
      .from(RUST_IMAGE)
      .withEnvVariable("DEBIAN_FRONTEND", "noninteractive")
      .withEnvVariable("CARGO_INCREMENTAL", "0")
      .withEnvVariable("MISE_VERSION", "2026.11.12")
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
        "mosh",
        "patchelf",
        "pkg-config",
      ])
      .withExec(["rustup", "component", "add", "clippy", "rustfmt"])
      .withWorkdir("/app")
      .withMountedCache("/usr/local/cargo/git", cargoGit)
      .withMountedCache("/usr/local/cargo/registry", cargoRegistry)
      .withMountedCache("/app/src-tauri/target", cargoTarget)
      .withEnvVariable("GOMODCACHE", "/go-cache/mod")
      .withEnvVariable("GOCACHE", "/go-cache/build")
      .withMountedCache("/go-cache", goCache)
      .withMountedCache("/mise", miseData)
      .withFile("/tmp/install-mise.sh", miseInstaller)
      .withExec(["/bin/sh", "/tmp/install-mise.sh"])
      .withFile("/app/mise.toml", source.file("mise.toml"))
      .withFile("/app/mise.lock", source.file("mise.lock"))
      .withExec(["mise", "trust", "/app/mise.toml"])
      .withExec(["mise", "install", "--locked", "zig", "go"])
      .withEnvVariable("ZIG_GLOBAL_CACHE_DIR", "/opt/zig-cache")
      .withFile(`/opt/zig-cache/p/${aroHash}.tar.gz`, aro)
      .withDirectory("/app", source, {
        // Rust embeds the shell bootstrap and reads fixtures shared with the UI.
        include: [
          "src-tauri/**",
          "bootstrap/**",
          "test-fixtures/**",
          "src/shittyui/fixtures/**",
          "netbird/**",
          ".cargo/**",
        ],
        exclude: SOURCE_EXCLUDES,
      });
  }

  private androidBase(source: Directory) {
    const ndk = dag
      .container()
      .from(RUST_IMAGE)
      .withMountedFile(
        "/tmp/ndk.zip",
        dag.http(`https://dl.google.com/android/repository/${NDK}-linux.zip`),
      )
      .withExec([
        "sh",
        "-ec",
        `echo "${NDK_SHA256}  /tmp/ndk.zip" | sha256sum -c -
         unzip -q /tmp/ndk.zip -d /opt`,
      ])
      .directory(`/opt/${NDK}`);
    const bin = "/opt/ndk/toolchains/llvm/prebuilt/linux-x86_64/bin";
    // API 24 is minSdkVersion in src-tauri/tauri.conf.json.
    const clang = `${bin}/aarch64-linux-android24-clang`;

    return this.rustBase(source)
      .withMountedDirectory("/opt/ndk", ndk)
      .withEnvVariable("NDK_HOME", "/opt/ndk")
      .withEnvVariable("ANDROID_NDK_HOME", "/opt/ndk")
      .withEnvVariable("CC_aarch64_linux_android", clang)
      .withEnvVariable("CXX_aarch64_linux_android", `${clang}++`)
      .withEnvVariable("AR_aarch64_linux_android", `${bin}/llvm-ar`)
      .withEnvVariable("CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER", clang)
      .withExec(["rustup", "target", "add", "aarch64-linux-android"]);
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
  async android(source: Directory): Promise<string> {
    return this.execute(this.androidBase(source), ANDROID_CHECKS);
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
