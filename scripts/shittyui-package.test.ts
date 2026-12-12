import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

void test("a fresh Node consumer can replay the shipped protocol fixture without the app", () => {
  const cwd = mkdtempSync(join(tmpdir(), "shittyui-consumer-"));
  try {
    execFileSync(process.execPath, ["scripts/pack-shittyui.ts"], {
      stdio: "inherit",
    });
    writeFileSync(
      join(cwd, "package.json"),
      JSON.stringify({ name: "reader-smoke", private: true, type: "module" }),
    );
    const { version } = JSON.parse(
      readFileSync("src/shittyui/core/package.json", "utf8"),
    ) as { version: string };
    const archive = resolve(
      "target/shittyui-pack/shittyui-core-" + version + ".tgz",
    );
    execFileSync("pnpm", ["add", "--offline", "--ignore-scripts", archive], {
      cwd,
      stdio: "inherit",
    });
    const proof = `
import assert from "node:assert/strict";
import {decodeShittyUiSnapshot, historyMatches, parseRecording, FEED_PROTOCOL} from "@shittyui/core";
import commands from "@shittyui/core/fixtures/commands.json" with { type: "json" };
import recording from "@shittyui/core/protocol/recording.json" with { type: "json" };
assert.equal(typeof window, "undefined");
assert.equal(typeof document, "undefined");
const history=decodeShittyUiSnapshot(commands);
const matches=historyMatches(history.items,"UTC","failed",new Set());
assert.equal(matches[0].id,2);
assert.equal(matches[0].title,"pnpm test");
assert.equal(parseRecording(JSON.stringify(recording), {version:FEED_PROTOCOL,features:["updates"]}).length,recording.length);
assert.throws(()=>decodeShittyUiSnapshot({...commands,version:9876}));
`;
    writeFileSync(join(cwd, "proof.mjs"), proof);
    execFileSync(process.execPath, ["proof.mjs"], { cwd, stdio: "inherit" });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
