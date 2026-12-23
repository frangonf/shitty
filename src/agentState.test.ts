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

it("pairs out-of-order results by an explicit call ID and keeps ambiguous events separate", () => {
  const tool = {
    kind: "tool" as const,
    text: "edit",
    path: "a.ts",
    callId: "a",
  };
  const end = {
    kind: "result" as const,
    callId: "b",
    text: "finished",
    diff: "+yes",
    failed: false,
  };
  let state = receiveAgent(emptyAgent(), tool);
  state = receiveAgent(state, { ...tool, callId: "b", path: "b.ts" });
  state = receiveAgent(state, end);
  state = receiveAgent(state, { ...end, callId: "a", failed: true });
  expect(state.entries).toMatchObject([
    { kind: "result", path: "a.ts", failed: true },
    { kind: "result", path: "b.ts", diff: "+yes" },
  ]);
  const duplicate = receiveAgent(receiveAgent(emptyAgent(), tool), tool);
  expect(receiveAgent(duplicate, { ...end, callId: "a" }).entries).toHaveLength(
    3,
  );
  expect(
    receiveAgent(duplicate, { ...end, callId: null }).entries,
  ).toHaveLength(3);
  expect(receiveAgent(state, end).entries).toHaveLength(3);
});

it("keeps a turn running through a model error but not a rejected prompt", () => {
  const running = receiveAgent(emptyAgent(), { kind: "running" });
  const retrying = receiveAgent(running, {
    kind: "error",
    text: "overloaded",
    running: true,
  });
  expect(retrying.phase).toBe("running");
  expect(retrying.entries.at(-1)).toMatchObject({ text: "overloaded" });
  expect(receiveAgent(retrying, { kind: "idle" }).phase).toBe("ready");
  expect(receiveAgent(running, { kind: "error", text: "busy" }).phase).toBe(
    "ready",
  );
});
