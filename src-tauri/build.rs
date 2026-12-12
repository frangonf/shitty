use std::{env, path::PathBuf, process::Command};

fn main() {
    println!("cargo:rustc-check-cfg=cfg(netbird_lab)");
    println!("cargo:rerun-if-env-changed=SHITTY_NETBIRD_LAB");
    let os = env::var("CARGO_CFG_TARGET_OS").unwrap();
    if os == "android" {
        build_netbird(true);
    } else if os == "linux" && env::var("SHITTY_NETBIRD_LAB").as_deref() == Ok("1") {
        println!("cargo:rustc-cfg=netbird_lab");
        build_netbird(false);
    }
    tauri_build::build()
}

fn build_netbird(android: bool) {
    println!("cargo:rerun-if-changed=../netbird");
    let mut go = Command::new("go");
    go.current_dir("../netbird").env("CGO_ENABLED", "1").args([
        "build",
        "-mod=readonly",
        "-trimpath",
        "-buildmode=c-shared",
    ]);
    let mut out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    if android {
        println!("cargo:rerun-if-env-changed=NDK_HOME");
        let (arch, abi, compiler) = match env::var("CARGO_CFG_TARGET_ARCH").unwrap().as_str() {
            "aarch64" => ("arm64", "arm64-v8a", "aarch64-linux-android"),
            "x86_64" => ("amd64", "x86_64", "x86_64-linux-android"),
            _ => panic!("Unsupported Android target"),
        };
        let host = match env::consts::OS {
            "linux" => "linux-x86_64",
            "macos" => "darwin-x86_64",
            _ => panic!("Android builds require Linux or macOS"),
        };
        let cc = PathBuf::from(env::var_os("NDK_HOME").expect("Use scripts/run-android.ts")).join(
            format!("toolchains/llvm/prebuilt/{host}/bin/{compiler}24-clang"),
        );
        go.env("GOOS", "android").env("GOARCH", arch).env("CC", cc);
        // anet's Android implementation uses go:linkname for net.zoneCache.
        go.args(["-ldflags", "-s -w -checklinkname=0 -extldflags=-Wl,-z,max-page-size=16384,-soname,libshitty_netbird.so"]);
        out = env::current_dir()
            .unwrap()
            .join("gen/android/app/src/main/jniLibs")
            .join(abi);
        std::fs::create_dir_all(&out).unwrap();
        let notice = env::current_dir()
            .unwrap()
            .join("gen/android/app/src/main/assets/netbird-LICENSE.txt");
        std::fs::create_dir_all(notice.parent().unwrap()).unwrap();
        std::fs::copy("../netbird/LICENSE.netbird", notice).unwrap();
    }
    let lib = out.join("libshitty_netbird.so");
    assert!(
        go.arg("-o")
            .arg(&lib)
            .arg(".")
            .status()
            .expect("Install Go with mise install")
            .success(),
        "NetBird build failed"
    );
    println!("cargo:rerun-if-changed={}", lib.display());
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=dylib=shitty_netbird");
}
