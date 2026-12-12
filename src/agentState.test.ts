import { it, expect } from "vitest";
import { receiveAgent, emptyAgent } from "./agentState";

it("keeps diffs apart from adjacent streamed text and bounds the transcript", () => {
  let state = emptyAgent();
  state = receiveAgent(state, { kind: "running" });
  for (let i = 0; i < 100; i++)
    state = receiveAgent(state, {
      kind: "tool",
      text: "edit",
      path: "src/lib.rs",
    });
  state = receiveAgent(state, {
    kind: "result",
    text: "done",
    failed: false,
    diff: "+ok",
  });
  state = receiveAgent(state, { kind: "text", text: "**done" });
  state = receiveAgent(state, { kind: "text", text: "**" });
  expect(state.entries).toHaveLength(80);
  expect(state.entries.at(-2)).toMatchObject({ diff: "+ok" });
  expect(state.entries.at(-1)).toEqual({ kind: "text", text: "**done**" });
  expect(state.phase).toBe("running");
  expect(receiveAgent(state, { kind: "idle" }).phase).toBe("ready");
});
