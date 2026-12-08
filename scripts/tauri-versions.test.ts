import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  cargoDependency,
  cargoLockVersion,
  describeMismatch,
  minorLine,
  readTauriVersions,
} from "./tauri-versions.ts";

const toml = `[build-dependencies]
tauri-build = { version = "=2.8.0", features = [] }

[dependencies]
tauri = { version = "=2.13.0", default-features = false, features = ["wry"] }
`;

const lock = `[[package]]
name = "tauri-build"
version = "2.8.0"

[[package]]
name = "tauri"
version = "2.13.0"
`;

await test("minorLine keeps major.minor for versions and Cargo requirements", () => {
  assert.equal(minorLine("2.13.0", "pkg"), "2.13");
  assert.equal(minorLine("=2.13.0", "crate"), "2.13");
  assert.equal(minorLine("^2.13", "crate"), "2.13");
  assert.equal(minorLine("2.14.0-beta.1", "pkg"), "2.14");
  assert.throws(() => minorLine("2", "crate"), /does not pin a major\.minor/);
  assert.throws(
    () => minorLine(">=2.13, <3", "crate"),
    /does not pin a major\.minor/,
  );
});

await test("cargoDependency reads direct dependencies only", () => {
  assert.equal(cargoDependency(toml, "tauri"), "=2.13.0");
  assert.throws(
    () => cargoDependency(toml, "tauri-build"),
    /not a direct dependency/,
  );
});

await test("cargoLockVersion matches whole crate names", () => {
  assert.equal(cargoLockVersion(lock, "tauri"), "2.13.0");
  assert.equal(cargoLockVersion(lock, "tauri-build"), "2.8.0");
  assert.equal(cargoLockVersion(lock, "tauri-utils"), null);
});

await test("describeMismatch allows patch drift but explains minor drift", () => {
  assert.equal(
    describeMismatch({ api: "2.13.0", crate: "=2.13.0", locked: "2.13.0" }),
    null,
  );
  assert.equal(
    describeMismatch({ api: "2.13.1", crate: "=2.13.0", locked: "2.13.0" }),
    null,
  );
  assert.match(
    describeMismatch({ api: "2.13.0", crate: "=2.12.7", locked: "2.12.7" }) ??
      "",
    /not on the same major\.minor line/,
  );
  assert.match(
    describeMismatch({ api: "2.13.0", crate: "=2.13.0", locked: "2.14.0" }) ??
      "",
    /Cargo\.lock 2\.14\.0/,
  );
  assert.match(
    describeMismatch({ api: "2.13.0", crate: "=2.13.0", locked: null }) ?? "",
    /does not resolve tauri/,
  );
});

await test("the repository's Tauri packages build together", () => {
  assert.equal(describeMismatch(readTauriVersions()), null);
});

await test("the CLI exits non-zero when the halves drift", () => {
  const root = mkdtempSync(join(tmpdir(), "tauri-versions-"));
  try {
    mkdirSync(join(root, "src-tauri"));
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ dependencies: { "@tauri-apps/api": "2.13.0" } }),
    );
    writeFileSync(join(root, "src-tauri", "Cargo.toml"), toml);
    writeFileSync(
      join(root, "src-tauri", "Cargo.lock"),
      lock.replace('version = "2.13.0"', 'version = "2.12.7"'),
    );
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("./tauri-versions.ts", import.meta.url)), root],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /not on the same major\.minor line/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
