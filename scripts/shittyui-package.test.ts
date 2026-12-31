import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { buildReader, createConsumer, install } from "./build-reader.ts";

void test("a fresh consumer replays the shipped protocol and builds a React host before installing adapters", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "shittyui-consumer-"));
  try {
    execFileSync(process.execPath, ["scripts/pack-shittyui.ts"], {
      stdio: "inherit",
    });
    createConsumer(cwd);
    const proof = `
import assert from "node:assert/strict";
import {decodeFeedAgreement, FeedReader, decodeShittyUiSnapshot, historyMatches, parseRecording, FEED_PROTOCOL} from "@shittyui/core";
import {parseResultPlugin, projectResult} from "@shittyui/core";
import schema from "@shittyui/core/protocol/agreement.schema.json" with { type: "json" };
import commands from "@shittyui/core/fixtures/commands.json" with { type: "json" };
import recording from "@shittyui/core/protocol/recording.json" with { type: "json" };
assert.equal(typeof window, "undefined");
assert.equal(typeof document, "undefined");
assert.equal(schema.properties.version.const,FEED_PROTOCOL);
const reader=new FeedReader(recording[0],decodeFeedAgreement({version:FEED_PROTOCOL,features:["copy"]}));
assert.equal(reader.canOffer("copy"),false);
reader.receive(recording[0]);
assert.equal(reader.canOffer("copy"),true);
assert.equal(reader.canOffer("input"),false);
const view=parseResultPlugin(JSON.stringify({version:1,id:"list",name:"List",input:"tsv",view:"table",columns:[{key:0,label:"Item"}]}));
assert.deepEqual(projectResult(view,["hello"],false).rows[0].cells,["hello"]);
const history=decodeShittyUiSnapshot(commands);
const matches=historyMatches(history.items,"UTC","failed",new Set());
assert.equal(matches[0].id,2);
assert.equal(matches[0].title,"pnpm test");
assert.equal(parseRecording(JSON.stringify(recording), {version:FEED_PROTOCOL,features:["updates"]}).length,recording.length);
assert.throws(()=>decodeShittyUiSnapshot({...commands,version:9876}));
`;
    writeFileSync(join(cwd, "proof.mjs"), proof);
    execFileSync(process.execPath, ["proof.mjs"], { cwd, stdio: "inherit" });
    await buildReader(cwd, join(cwd, "dist"));
    install(
      cwd,
      ["potty", "xterm"],
      ["@types/react", "@types/react-dom", "@xterm/xterm"],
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
import {ShittyUi,JobReader,ToolReport,ResultViews} from "@shittyui/react";
import {readerStyles} from "@shittyui/react/styles";
import {decodeShittyUiSnapshot} from "@shittyui/core";
import commands from "@shittyui/core/fixtures/commands.json" with {type:"json"};
const snapshot=decodeShittyUiSnapshot(commands);
const html=renderToStaticMarkup(h("div",{},h(ShittyUi,{snapshot,theme:"light"}),h(ShittyUi,{snapshot,theme:"dark"})));
assert.ok(html.includes('data-shittyui="light"')&&html.includes('data-shittyui="dark"'));
assert.ok(html.includes("pnpm test"));
assert.equal(typeof JobReader,"function");
assert.equal(typeof ToolReport,"function");
assert.equal(typeof ResultViews,"function");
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
