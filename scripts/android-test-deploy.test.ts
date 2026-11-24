import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

await test("test deployment supplies only public connection defaults to the shared deploy task", () => {
  const config = readFileSync("mise.toml", "utf8");
  const task = config.match(
    /\[tasks\."deploy:android:test"\]([\s\S]*?)(?=\n\[tasks\.|$)/,
  )?.[1];

  assert.ok(task, "deploy:android:test task is missing");
  assert.match(task, /\.env\.android-test/);
  assert.match(task, /VITE_SHITTY_TEST_HOST/);
  assert.match(task, /VITE_SHITTY_TEST_USERNAME/);
  assert.match(task, /VITE_SHITTY_TEST_PORT/);
  assert.match(task, /^mise run deploy:android$/m);
  assert.doesNotMatch(task, /PASSWORD|PASSPHRASE|PRIVATE_KEY/);
});
