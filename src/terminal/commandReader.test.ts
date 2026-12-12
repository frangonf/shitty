// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { decodeShittyUiSnapshot, historyCursor } from "./semanticSnapshot";
import { historyMatches } from "./feedMemory";

it("finds the failed run in the Rust fixture without a browser or React", () => {
  const data = readFileSync(
    new URL("./fixtures/commands.json", import.meta.url),
    "utf8",
  );
  const history = decodeShittyUiSnapshot(JSON.parse(data));
  expect(historyCursor(history)).toBe(4);
  expect(
    historyMatches(history.items, "UTC", "failed", new Set()),
  ).toMatchObject([{ id: 2, line: 1, title: "pnpm test" }]);
});
