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
    const reader = resolve(
      "target/shittyui-pack/shittyui-react-" + version + ".tgz",
    );
    const peers = [
      "react",
      "react-dom",
      "@types/react",
      "@types/react-dom",
      "@xterm/xterm",
    ].map((name) => name + "@link:" + resolve("node_modules", name));
    execFileSync(
      "pnpm",
      [
        "add",
        "--offline",
        "--ignore-scripts",
        reader,
        ...["potty", "xterm"].map((name) =>
          resolve(
            "target/shittyui-pack/shittyui-" + name + "-" + version + ".tgz",
          ),
        ),
        ...peers,
      ],
      { cwd, stdio: "inherit" },
    );
    const reactProof = `
import assert from "node:assert/strict";
import {createElement as h} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import { TaskMarkers } from "@shittyui/xterm";
import { readJob } from "@shittyui/potty";
assert.equal(await readJob({}, {captured:false}),null);
const markers=new TaskMarkers({session:"one",epoch:"one"});
assert.equal(markers.reveal(1),false);
markers.dispose();
import {ShittyUi,JobReader,ToolReport} from "@shittyui/react";
import {readerStyles} from "@shittyui/react/styles";
import {decodeShittyUiSnapshot} from "@shittyui/core";
import commands from "@shittyui/core/fixtures/commands.json" with {type:"json"};
const snapshot=decodeShittyUiSnapshot(commands);
const html=renderToStaticMarkup(h("div",{},h(ShittyUi,{snapshot,theme:"light"}),h(ShittyUi,{snapshot,theme:"dark"})));
assert.ok(html.includes('data-shittyui="light"')&&html.includes('data-shittyui="dark"'));
assert.ok(html.includes("pnpm test"));
assert.equal(typeof JobReader,"function");
assert.equal(typeof ToolReport,"function");
assert.ok(readerStyles.includes("data-shittyui")&&readerStyles.includes(".remote-jobs"));
assert.ok(!readerStyles.includes("@source"));
`;
    writeFileSync(join(cwd, "reader.mjs"), reactProof);
    execFileSync(process.execPath, ["reader.mjs"], { cwd, stdio: "inherit" });
    writeFileSync(
      join(cwd, "reader.tsx"),
      `
export { TaskMarkers } from "@shittyui/xterm";
export { readJob } from "@shittyui/potty";
import { ShittyUi, type ShittyUiProps } from "@shittyui/react";
import { readerStyles } from "@shittyui/react/styles";
import type { ShittyUiSnapshot } from "@shittyui/core";
export const Reader = (props: ShittyUiProps & {snapshot:ShittyUiSnapshot}) =>
  <><style>{readerStyles}</style><ShittyUi {...props}/></>;
`,
    );
    execFileSync(
      "tsc",
      [
        "--noEmit",
        "--strict",
        "--target",
        "es2022",
        "--module",
        "nodenext",
        "--jsx",
        "react-jsx",
        "reader.tsx",
      ],
      { cwd, stdio: "inherit" },
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
