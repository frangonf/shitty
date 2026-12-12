// @vitest-environment node
import { expect, it } from "vitest";
import { liveSurface } from "./liveSurface";
import {
  type CommandItem,
  type ShittyUiSnapshot,
  UI_SNAPSHOT_VERSION,
} from "./semanticSnapshot";

const prompt: CommandItem = {
  id: 2,
  kind: "command",
  phase: "editing",
  command: "vi\n:wq",
  cursorOffset: 6,
  exitStatus: null,
  workingDirectory: null,
  output: [],
  commandTruncated: false,
  outputTruncated: false,
};
const history: CommandItem = {
  ...prompt,
  id: 1,
  phase: "completed",
  cursorOffset: null,
};
const feed: ShittyUiSnapshot = {
  version: UI_SNAPSHOT_VERSION,
  revision: 1,
  integration: "active",
  items: [history, prompt],
};
const primary = { altScreen: false };

it("trusts a single editing tail irrespective of command text or line count", () => {
  expect(liveSurface(feed, primary)).toBe("prompt");
  expect(
    liveSurface(
      {
        ...feed,
        items: [history, { ...prompt, phase: "running", cursorOffset: null }],
      },
      primary,
    ),
  ).toBe("running-grid");
  expect(liveSurface({ ...feed, items: [history] }, primary)).toBe("grid");
  expect(
    liveSurface({ ...feed, items: [{ ...prompt, id: 1 }, prompt] }, primary),
  ).toBe("grid");
});
it("gives alternate and mouse modes precedence over a stale editing prompt", () => {
  expect(liveSurface(feed, { altScreen: true })).toBe("grid");
  expect(liveSurface(feed, { altScreen: false, mouseTracking: true })).toBe(
    "grid",
  );
  expect(liveSurface(null, primary)).toBe("grid");
  expect(liveSurface({ ...feed, integration: "pending" }, primary)).toBe(
    "grid",
  );
  expect(liveSurface({ ...feed, integration: "unavailable" }, primary)).toBe(
    "grid",
  );
});
