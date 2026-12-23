import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

function scope(...paths: string[]) {
  return execFileSync("bash", ["ci/src/scope.sh"], {
    input: paths.map((path) => path + "\0").join(""),
    encoding: "utf8",
  }).trim();
}

await test("CI skips application checks only for documentation", () => {
  assert.equal(
    scope("docs/roadmap.md", "docs/learnings/input.md", "README.md"),
    "docs",
  );
  assert.equal(scope("docs/tool.ts"), "check");
  assert.equal(scope(), "check");
});

await test("CI skips only Rust for isolated frontend changes", () => {
  assert.equal(scope("src/terminal/file\nname.ts", "AGENTS.md"), "frontend");
  assert.equal(scope("README.md", "index.html"), "frontend");
  for (const path of [
    "src-tauri/src/lib.rs",
    "bootstrap/zsh.zsh",
    "test-fixtures/vt/foo",
    "src/shittyui/fixtures/commands.json",
    "netbird/main.go",
    "pnpm-lock.yaml",
    "ci/src/index.ts",
    ".github/workflows/ci.yml",
    "unknown",
  ]) {
    // Includes moves from outside src/ to src/ with rename detection off.
    assert.equal(scope(path, "src/app.ts"), "check", path);
    assert.equal(scope("src/app.ts", path), "check", path);
  }
});
